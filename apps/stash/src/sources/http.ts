import {NodeHttpClient} from '@effect/platform-node'

import type {Duration} from 'effect'
import {
	Array,
	ByteSize,
	Context,
	Effect,
	Function,
	Number,
	Option,
	Predicate,
	Random,
	Redacted,
	Schema,
	Stream,
	flow,
	pipe
} from 'effect'

import {HttpClient, HttpClientRequest} from 'effect/http'
import type {HttpClientResponse} from 'effect/http'
import type {Dns} from 'effect/net'
import {NetAddress} from 'effect/net'

import {fetchDecoded} from '@deslop/runtime/shared/fetch'
import {answered, withOutcome} from '@deslop/runtime/shared/spans'

import {sourceSpanAttributes} from './telemetry.ts'

import {publicUrl, sticky, webUrl} from '#notes/content.ts'
import type {PublicUrl} from '#notes/content.ts'
import {NotesError} from '#notes/contract.ts'

const UNREACHABLE = 'The link could not be loaded.'

export const Exit = Context.Reference<Option.Option<Redacted.Redacted>>('@deslop/stash/sources/server/Exit', {
	defaultValue: Option.none
})

export function timeLimit(duration: Duration.Input, message: string, reason: NotesError['reason']) {
	return Effect.timeoutOrElse({duration, orElse: () => Effect.fail(NotesError.make({message, reason}))})
}

const pictureTooLarge = answered(NotesError.make({message: 'The picture is too large.', reason: Option.none()}))
const sourceTooLarge = answered(
	NotesError.make({message: 'The source is too large to read.', reason: Option.some('TooLarge')})
)

export function bytesWithin(limit: number, tooLarge: NotesError = pictureTooLarge) {
	return (response: HttpClientResponse.HttpClientResponse) =>
		response.stream.pipe(
			Stream.mapError(cause =>
				NotesError.make({
					cause: Option.some(Redacted.make(cause)),
					message: 'The source could not be read.',
					reason: Option.none()
				})
			),
			// Stop buffering as soon as it is more than Stash keeps.
			Stream.limitBytes(ByteSize.bytes(limit), () => Stream.fail(tooLarge)),
			Stream.mkUint8Array,
			Effect.tap(bytes => Effect.annotateCurrentSpan('bytes', bytes.byteLength))
		)
}

function textWithin(limit: number) {
	return flow(
		bytesWithin(limit, sourceTooLarge),
		Effect.map(bytes => new TextDecoder().decode(bytes))
	)
}
export const page = textWithin(6 * 1024 * 1024)
export const api = textWithin(4 * 1024 * 1024)

// Pinning the checked address stops a rebinding host from reaching the tailnet; the proxy resolves outside it.
const readSource = Effect.fnUntraced(function* <A, E>(
	target: PublicUrl,
	read: (response: HttpClientResponse.HttpClientResponse) => Effect.Effect<A, E>
) {
	const address = NetAddress.formatIp(target.address)
	const session = `${yield* Random.nextIntBetween(10_000_000, 99_999_999)}`
	const proxy = Option.map(yield* Exit, sticky(session))
	return yield* fetchDecoded(
		HttpClientRequest.get(target.url, {
			headers: {
				accept: 'text/html,application/json,image/*',
				'accept-language': 'en-US,en;q=0.9',
				'user-agent': 'Mozilla/5.0 (compatible; DeslopNotes/1.0)'
			}
		}),
		response =>
			read(response).pipe(
				Effect.when(Effect.succeed(response.status === 200)),
				Effect.map(body => ({
					body,
					location: Option.fromUndefinedOr(response.headers['location']),
					status: response.status,
					type: response.headers['content-type'] ?? ''
				}))
			),
		'15 seconds'
	).pipe(
		// Each request owns an agent pinned to its checked address or its proxy.
		Effect.provideServiceEffect(
			HttpClient.HttpClient,
			Effect.provideServiceEffect(
				NodeHttpClient.makeNodeHttp,
				NodeHttpClient.HttpAgent,
				NodeHttpClient.makeAgent(
					Option.match(proxy, {
						onNone: () => ({
							autoSelectFamily: false,
							// oxlint-disable-next-line unicorn/no-null -- Node's lookup callback takes null as its success.
							lookup: (_hostname, _options, callback) => callback(null, address, 4)
						}),
						// Expo's types make NODE_ENV required in every environment object.
						onSome: exit => ({
							proxyEnv: {HTTP_PROXY: Redacted.value(exit), HTTPS_PROXY: Redacted.value(exit), NODE_ENV: 'production'}
						})
					})
				)
			)
		),
		Effect.provideService(HttpClient.TracerDisabledWhen, Function.constTrue),
		// The source is not a caller of ours: its request carries no trace context, whether or not this attempt keeps a span.
		Effect.provideService(HttpClient.TracerPropagationEnabled, false),
		Effect.mapError(cause =>
			pipe(
				cause,
				Option.liftPredicate(Schema.is(NotesError)),
				Option.getOrElse(() =>
					NotesError.make({
						cause: Option.some(Redacted.make(cause)),
						message: UNREACHABLE,
						reason: Option.some('Unreachable')
					})
				)
			)
		)
	)
}, Effect.scoped)

export function attempt<A, E>(
	target: PublicUrl,
	read: (response: HttpClientResponse.HttpClientResponse) => Effect.Effect<A, E>
) {
	return Effect.withSpan(
		readSource(target, read).pipe(
			Effect.tap(found => Effect.annotateCurrentSpan('status', found.status)),
			// The message is Stash's own words; what the site or the network said can hold the address.
			Effect.tapError(error => Effect.annotateCurrentSpan('failure', error.message)),
			withOutcome
		),
		'Sources.fetch',
		{attributes: sourceSpanAttributes(target.url)}
	)
}

// A status is the link's own answer, except that the proxy asks for its key, or that a service Stash reads links through is busy or down.
export function refusal(
	message: string,
	reason: NotesError['reason'],
	from: {readonly service: boolean; readonly status: number}
) {
	const error = NotesError.make({message, reason})
	if (from.status === 407 || (from.service && (from.status === 429 || from.status >= 500))) return error
	return answered(error)
}

export const follow = Effect.fn('Http.follow')(function* <A, E>(
	url: URL,
	read: (response: HttpClientResponse.HttpClientResponse) => Effect.Effect<A, E>,
	hops: number,
	options: {readonly service?: boolean; readonly visit?: (url: URL) => Effect.Effect<void>} = {}
): Effect.fn.Return<{body: A; type: string; url: URL}, NotesError, Dns.Dns> {
	if (Predicate.isNotUndefined(options.visit)) yield* options.visit(url)
	const service = options.service === true
	const proxied = Option.isSome(yield* Exit)
	const answer = yield* attempt(yield* publicUrl(url), read).pipe(
		Effect.filterOrFail(
			// A residential exit can be offline or flagged; each new try gets another exit address.
			found => !proxied || !Array.contains([403, 429, 500, 502, 503], found.status),
			found => refusal(UNREACHABLE, Option.some('Unreachable'), {service, status: found.status})
		),
		timeLimit('15 seconds', UNREACHABLE, Option.some('Unreachable')),
		Effect.retry({times: proxied ? 2 : 0, while: error => Option.contains(error.reason, 'Unreachable')})
	)
	if (answer.status >= 300 && answer.status < 400 && Option.isSome(answer.location)) {
		if (hops === 5) {
			return yield* answered(NotesError.make({message: 'The link redirects too often.', reason: Option.none()}))
		}
		return yield* follow(yield* webUrl(answer.location.value, {base: url}), read, Number.increment(hops), options)
	}
	if (Option.isNone(answer.body)) {
		return yield* refusal(`The link answered with status ${answer.status}.`, Option.none(), {
			service,
			status: answer.status
		})
	}
	return yield* Effect.succeed({body: answer.body.value, type: answer.type, url})
})

export const decode = Effect.fn('Http.decode')(function* <S extends Schema.Constraint>(schema: S, url: URL) {
	return yield* Effect.mapError(
		Schema.decodeEffect(Schema.fromJsonString(schema))((yield* follow(url, api, 0, {service: true})).body),
		cause =>
			NotesError.make({
				cause: Option.some(cause),
				message: 'The source answered in an unknown format.',
				reason: Option.none()
			})
	)
})
