import {NodeHttpClient} from '@effect/platform-node'

import type {Duration} from 'effect'
import {
	Array,
	Boolean,
	ByteSize,
	Context,
	Effect,
	Function,
	Layer,
	Option,
	Random,
	Redacted,
	Schema,
	Stream,
	pipe
} from 'effect'

import {HttpClient} from 'effect/http'
import type {HttpClientResponse} from 'effect/http'
import type {Dns} from 'effect/net'
import {NetAddress} from 'effect/net'

import {sourceSpanAttributes} from './telemetry.ts'

import {publicAddress, sticky} from '#notes/content.ts'
import {NotesError} from '#notes/contract.ts'

const UNREACHABLE = 'The link could not be loaded.'

export const Exit = Context.Reference<Option.Option<Redacted.Redacted>>('@deslop/stash/sources/server/Exit', {
	defaultValue: Option.none
})

export function timeLimit(duration: Duration.Input, message: string, reason?: NotesError['reason']) {
	return Effect.timeoutOrElse({duration, orElse: () => Effect.fail(NotesError.make({message, reason}))})
}

function readText(bytes: number) {
	return (response: HttpClientResponse.HttpClientResponse) =>
		pipe(
			response.stream,
			Stream.mapError(cause =>
				NotesError.make({cause: Redacted.make(cause), message: 'The source could not be read.'})
			),
			Stream.limitBytes(ByteSize.bytes(bytes), () =>
				Stream.fail(NotesError.make({message: 'The source is too large to read.'}))
			),
			Stream.decodeText,
			Stream.mkString
		)
}

export function imageBytes(response: HttpClientResponse.HttpClientResponse) {
	return pipe(
		response.stream,
		Stream.mapError(cause => NotesError.make({cause: Redacted.make(cause), message: 'The picture could not be read.'})),
		// Pictures are kept at full size; only one larger than any photo is refused.
		Stream.limitBytes(ByteSize.mebibytes(40), () =>
			Stream.fail(NotesError.make({message: 'The picture is too large.'}))
		),
		Stream.mkUint8Array
	)
}
export const page = readText(6 * 1024 * 1024)
export const api = readText(4 * 1024 * 1024)

// Pinning the checked address stops a rebinding host from reaching the tailnet; the proxy resolves outside it.
const readSource = Effect.fnUntraced(function* <A, E>(
	url: URL,
	read: (response: HttpClientResponse.HttpClientResponse) => Effect.Effect<A, E>
) {
	const address = NetAddress.formatIp(yield* publicAddress(url))
	const session = `${yield* Random.nextIntBetween(10_000_000, 99_999_999)}`
	const proxy = Option.map(yield* Exit, sticky(session))
	return yield* pipe(
		HttpClient.get(url, {
			headers: {
				accept: 'text/html,application/json,image/*',
				'accept-language': 'en-US,en;q=0.9',
				'user-agent': 'Mozilla/5.0 (compatible; DeslopNotes/1.0)'
			}
		}),
		Effect.flatMap(response =>
			pipe(
				read(response),
				Effect.when(Effect.succeed(response.status === 200)),
				Effect.map(body => ({
					body,
					location: response.headers['location'],
					status: response.status,
					type: response.headers['content-type'] ?? ''
				}))
			)
		),
		Effect.scoped,
		// oxlint-disable-next-line effecttsgo/strict-effect-provide -- Each request owns an agent pinned to its checked address or its proxy.
		Effect.provide(
			Layer.provide(
				NodeHttpClient.layerNodeHttpNoAgent,
				Option.match(proxy, {
					onNone: () =>
						NodeHttpClient.layerAgentOptions({
							autoSelectFamily: false,
							// oxlint-disable-next-line unicorn/no-null -- Node's lookup callback takes null on success.
							lookup: (_hostname, _options, callback) => callback(null, address, 4)
						}),
					// Expo's types make NODE_ENV required in every environment object.
					onSome: exit =>
						NodeHttpClient.layerAgentOptions({
							proxyEnv: {HTTP_PROXY: Redacted.value(exit), HTTPS_PROXY: Redacted.value(exit), NODE_ENV: 'production'}
						})
				})
			)
		),
		Effect.provideService(HttpClient.TracerDisabledWhen, Function.constTrue),
		Effect.mapError(cause =>
			pipe(
				cause,
				Option.liftPredicate(Schema.is(NotesError)),
				Option.getOrElse(() =>
					NotesError.make({cause: Redacted.make(cause), message: UNREACHABLE, reason: 'Unreachable'})
				)
			)
		)
	)
})

export function attempt<A, E>(
	url: URL,
	read: (response: HttpClientResponse.HttpClientResponse) => Effect.Effect<A, E>
) {
	return pipe(
		readSource(url, read),
		Effect.tap(found => Effect.annotateCurrentSpan('status', found.status)),
		Effect.withSpan('Sources.fetch', {attributes: sourceSpanAttributes(url)})
	)
}

export const follow = Effect.fnUntraced(function* <A, E>(
	url: URL,
	read: (response: HttpClientResponse.HttpClientResponse) => Effect.Effect<A, E>,
	hops: number,
	visit: (url: URL) => Effect.Effect<void> = () => Effect.void
): Effect.fn.Return<{body: A; type: string; url: URL}, NotesError, Dns.Dns> {
	yield* visit(url)
	const proxied = Option.isSome(yield* Exit)
	const answer = yield* pipe(
		attempt(url, read),
		Effect.filterOrFail(
			// A residential exit can be offline or flagged; each new try gets another exit address.
			found => !proxied || !Array.contains([403, 429, 500, 502, 503], found.status),
			() => NotesError.make({message: UNREACHABLE, reason: 'Unreachable'})
		),
		timeLimit('15 seconds', UNREACHABLE, 'Unreachable'),
		Effect.retry({
			times: Boolean.match(proxied, {onFalse: Function.constant(0), onTrue: Function.constant(2)}),
			while: error => error.reason === 'Unreachable'
		})
	)
	if (answer.status >= 300 && answer.status < 400 && answer.location !== undefined) {
		if (hops === 5) return yield* NotesError.make({message: 'The link redirects too often.'})
		return yield* follow(new URL(answer.location, url), read, hops + 1, visit)
	}
	return yield* Option.match(answer.body, {
		onNone: () => Effect.fail(NotesError.make({message: `The link answered with status ${answer.status}.`})),
		onSome: body => Effect.succeed({body, type: answer.type, url})
	})
})

export const decode = Effect.fnUntraced(function* <S extends Schema.Constraint>(schema: S, url: URL) {
	return yield* Effect.mapError(
		Schema.decodeEffect(Schema.fromJsonString(schema))((yield* follow(url, api, 0)).body),
		cause => NotesError.make({cause, message: 'The source answered in an unknown format.'})
	)
})
