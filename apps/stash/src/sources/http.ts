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
	RcMap,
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

import type {Origins} from '@deslop/runtime/server/origins'
import {fetchDecoded} from '@deslop/runtime/shared/fetch'
import {answered, answersHere, withOutcome} from '@deslop/runtime/shared/spans'

import {sourceSpanAttributes} from './telemetry.ts'

import {exitOf, publicUrl, webUrl} from '#notes/content.ts'
import type {PublicUrl} from '#notes/content.ts'
import {NotesError} from '#notes/contract.ts'

const UNREACHABLE = 'The link could not be loaded.'

// The connections of each site read through the proxy, open while pages and pictures of it are wanted, all from one exit address.
export function siteExits(proxy: Redacted.Redacted) {
	return RcMap.make({
		idleTimeToLive: '30 seconds',
		lookup: Effect.fnUntraced(function* (_site: string) {
			const exit = yield* exitOf(proxy)
			const agents = yield* NodeHttpClient.makeAgent({
				keepAlive: true,
				// Expo's types make NODE_ENV required in every environment object.
				proxyEnv: {HTTP_PROXY: exit, HTTPS_PROXY: exit, NODE_ENV: 'production'}
			})
			// Node hands back even a refused CONNECT socket, with its error listener removed.
			// Close it before reporting the refusal; a reset can already be on its way.
			const connect = agents.https.createConnection.bind(agents.https)
			agents.https.createConnection = (options, done) =>
				connect(options, (error, socket) => {
					if (Predicate.isNotNull(error)) {
						socket.on('error', Function.constVoid)
						socket.destroy()
					}
					done?.(error, socket)
				})
			return agents
		})
	})
}

export const Exits = Context.Reference<Option.Option<Effect.Success<ReturnType<typeof siteExits>>>>(
	'@deslop/stash/sources/http/Exits',
	{defaultValue: Option.none}
)

// Asked twice more while it fails for this reason, each time from another address, which whatever is asked of the site from then on leaves from.
export function retryElsewhere(hostname: string, reason: Option.Option.Value<NotesError['reason']>) {
	const leave = Effect.fnUntraced(function* (error: NotesError) {
		const exits = yield* Exits
		if (Option.isNone(exits) || !Option.contains(error.reason, reason)) return false
		yield* RcMap.invalidate(exits.value, hostname)
		return true
	})
	return <A, R>(attempt: Effect.Effect<A, NotesError, R>) => Effect.retry(attempt, {times: 2, while: leave})
}

export function timeLimit(duration: Duration.Input, message: string, reason: NotesError['reason']) {
	return Effect.timeoutOrElse({duration, orElse: () => Effect.fail(NotesError.make({message, reason}))})
}

const pictureTooLarge = answered(NotesError.make({message: 'The picture is too large.'}))
const sourceTooLarge = answered(
	NotesError.make({message: 'The source is too large to read.', reason: Option.some('Invalid')})
)

export function bytesWithin(limit: number, tooLarge: NotesError = pictureTooLarge) {
	return (response: HttpClientResponse.HttpClientResponse) =>
		response.stream.pipe(
			Stream.mapError(cause =>
				NotesError.make({cause: Option.some(Redacted.make(cause)), message: 'The source could not be read.'})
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
	const exits = yield* Exits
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
		Effect.provideServiceEffect(
			HttpClient.HttpClient,
			Effect.provideServiceEffect(
				NodeHttpClient.makeNodeHttp,
				NodeHttpClient.HttpAgent,
				Option.match(exits, {
					onNone: () =>
						NodeHttpClient.makeAgent({
							autoSelectFamily: false,
							// oxlint-disable-next-line unicorn/no-null -- Node's lookup callback takes null as its success.
							lookup: (_hostname, _options, callback) => callback(null, address, 4)
						}),
					onSome: RcMap.get(target.url.hostname)
				})
			)
		),
		Effect.provideService(HttpClient.TracerDisabledWhen, Function.constTrue),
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

// What the site answers. A residential exit can be offline or flagged, so a request it refuses is asked again from others.
export function ask<A, E>(
	url: URL,
	read: (response: HttpClientResponse.HttpClientResponse) => Effect.Effect<A, E>,
	options: {readonly service: boolean}
) {
	return Effect.flatMap(publicUrl(url), target =>
		readSource(target, read).pipe(
			Effect.tap(found => Effect.annotateCurrentSpan('status', found.status)),
			// Another try may still answer; when none does, whoever asked fails. The span keeps the message, Stash's own words; what the site or the network said can hold the address.
			Effect.tapError(() => answersHere(answered({}))),
			withOutcome,
			Effect.withSpan('Sources.fetch', {attributes: sourceSpanAttributes(url)}),
			Effect.filterOrFail(
				found => !Array.contains([403, 429, 500, 502, 503], found.status),
				found => refusal(UNREACHABLE, Option.some('Unreachable'), {...options, status: found.status})
			),
			timeLimit('15 seconds', UNREACHABLE, Option.some('Unreachable')),
			retryElsewhere(url.hostname, 'Unreachable')
		)
	)
}

export const follow = Effect.fn('Http.follow')(function* <A, E>(
	url: URL,
	read: (response: HttpClientResponse.HttpClientResponse) => Effect.Effect<A, E>,
	hops: number,
	options: {readonly service?: boolean; readonly visit?: (url: URL) => Effect.Effect<void>} = {}
): Effect.fn.Return<{body: A; type: string; url: URL}, NotesError, Dns.Dns | Origins> {
	if (Predicate.isNotUndefined(options.visit)) yield* options.visit(url)
	const service = options.service === true
	const answer = yield* ask(url, read, {service})
	if (answer.status >= 300 && answer.status < 400 && Option.isSome(answer.location)) {
		if (hops === 5) {
			return yield* answered(NotesError.make({message: 'The link redirects too often.'}))
		}
		return yield* follow(yield* webUrl(answer.location.value, {base: url}), read, Number.increment(hops), options)
	}
	if (Option.isNone(answer.body)) {
		return yield* refusal(`The link answered with status ${answer.status}.`, Option.none(), {
			service,
			status: answer.status
		})
	}
	return {body: answer.body.value, type: answer.type, url}
})

export const decode = Effect.fn('Http.decode')(function* <S extends Schema.Constraint>(schema: S, url: URL) {
	return yield* Effect.mapError(
		Schema.decodeEffect(Schema.fromJsonString(schema))((yield* follow(url, api, 0, {service: true})).body),
		cause => NotesError.make({cause: Option.some(cause), message: 'The source answered in an unknown format.'})
	)
})
