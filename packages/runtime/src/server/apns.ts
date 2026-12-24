import {NodeHttpClient} from '@effect/platform-node'

import {
	Array,
	Cache,
	Config,
	Context,
	DateTime,
	Duration,
	Effect,
	Exit,
	Function,
	Layer,
	Option,
	Predicate,
	Redacted,
	Ref,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'
import type {Scope} from 'effect'

import {Signature} from 'effect/crypto'
import {Base64} from 'effect/encoding'
import {HttpClient, HttpClientError, HttpClientRequest, HttpClientResponse} from 'effect/http'
import {Jwk, Jws} from 'effect/jose'

import {Origins} from '#server/origins.ts'
import {Installed} from '#server/scratch.ts'
import {ApnsAnswer, ApnsError, apnsAnswer, deviceHeaders, tooLargeAnswer} from '#shared/apns.ts'
import type {ApnsPriority, ApnsPushType, ApnsToken} from '#shared/apns.ts'
import {keyedLock} from '#shared/keyed-lock.ts'
import {DateTimeUtcFromSeconds} from '#shared/time.ts'

export type JwtClaims = typeof JwtClaims.Type
export const JwtClaims = Schema.fromJsonString(Schema.Struct({iat: DateTimeUtcFromSeconds, iss: Schema.String}))

type Target = {bundle: string; token: Redacted.Redacted<ApnsToken>}
type Payload = {aps: Record<string, unknown>; [key: string]: unknown}
type Alert = string | {body: string; title: string}
export type BroadcastEvent = typeof BroadcastEvent.Type
export const BroadcastEvent = Schema.Literals(['update', 'end'])
type AlertOptions = {alert: Alert; event?: never; [key: string]: unknown}
type AlertPayload = {aps: AlertOptions; [key: string]: unknown}
type BackgroundPayload = {aps: {'content-available': 1}; [key: string]: unknown}
type ActivityState = {'content-state': Record<string, unknown>; timestamp: number; [key: string]: unknown}

type ActivityStart = {
	aps: ActivityState & {alert: Alert; attributes: Record<string, unknown>; 'attributes-type': string; event: 'start'}
}

// A bundle ending in `.dev` is a Simulator build: its tokens are Apple's sandbox ones, registered by the app under its own bundle id, which every topic and path names.
function hostsOf(bundle: string) {
	if (String.endsWith(bundle, '.dev')) {
		return {
			app: String.slice(bundle, 0, -4),
			channels: 'https://api-manage-broadcast.sandbox.push.apple.com:2195',
			devices: 'https://api.sandbox.push.apple.com'
		}
	}
	return {
		app: bundle,
		channels: 'https://api-manage-broadcast.push.apple.com:2196',
		devices: 'https://api.push.apple.com'
	}
}

function deviceUrl(target: Target) {
	return `${hostsOf(target.bundle).devices}/3/device/${Redacted.value(target.token)}`
}

// What makes a push the same one again: where it goes, what Apple reads beside it and its bytes, but not the expiry a broadcast stamps from the clock.
function pushId(request: HttpClientRequest.HttpClientRequest) {
	const headers = pipe(
		['apns-channel-id', 'apns-collapse-id', 'apns-priority', 'apns-push-type', 'apns-topic'],
		Array.map(name => `${name}: ${request.headers[name] ?? ''}`),
		Array.join('\n')
	)
	const body = Predicate.isTagged(request.body, 'Uint8Array') ? new TextDecoder().decode(request.body.body) : ''
	return `${request.method} ${request.url}\n${headers}\n\n${body}`
}

export const layerApnsClient = Layer.effect(
	HttpClient.HttpClient,
	Effect.gen(function* () {
		// APNs requires HTTP/2.
		const dispatcher = yield* NodeHttpClient.makeDispatcherOptions({allowH2: true})
		return yield* Effect.provideService(NodeHttpClient.makeUndici, NodeHttpClient.Dispatcher, dispatcher)
	})
)

// Signing and HTTP failures can embed the private key, bearer or device token in their messages and requests: only what kind of failure it was is kept.
function asApnsError(message: string) {
	return <A, E extends {readonly _tag: string}, R>(self: Effect.Effect<A, E, R>) =>
		Effect.mapError(self, error =>
			ApnsError.make({
				cause: Option.some(
					HttpClientError.isHttpClientError(error) ? `${error._tag}: ${error.reason._tag}` : error._tag
				),
				message
			})
		)
}

const readReply = Effect.fnUntraced(
	function* (
		exchange: Effect.Effect<
			{channel: Option.Option<string>; reason: Effect.Effect<Option.Option<string>>; status: number},
			HttpClientError.HttpClientError,
			Scope.Scope
		>
	) {
		// Keep the headers if APNs answers but stalls before sending the optional reason.
		const received = yield* Ref.make(Option.none<Effect.Success<typeof exchange>>())
		const reason = yield* exchange.pipe(
			Effect.tap(reply => Ref.set(received, Option.some(reply))),
			Effect.flatMap(reply => (reply.status < 300 ? Effect.succeedNone : reply.reason)),
			Effect.timeoutOrElse({duration: '20 seconds', orElse: () => Effect.succeedNone})
		)
		const reply = yield* Effect.flatMap(Ref.get(received), Effect.fromOption)
		return {channel: reply.channel, reason, status: reply.status}
	},
	Effect.scoped,
	asApnsError('APNs did not answer.')
)

// Only the server owns signing and transport; the shared token schema has no native dependencies.
export class Apns extends Context.Service<Apns>()('@deslop/runtime/server/apns', {
	make: Effect.gen(function* () {
		const keyId = yield* Config.option(Config.String('APNS_KEY_ID'))
		const teamId = yield* Config.option(Config.String('APNS_TEAM_ID'))
		const privateKey = yield* Config.option(Config.Redacted('APNS_KEY'))
		// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- readReply keeps APNs' status when only the reason stalls, inside its own 20-second deadline
		const client = HttpClient.withScope(yield* HttpClient.HttpClient)
		const withSignature = Effect.provideService(Signature.Signature, yield* Signature.Signature)
		// Only the installed app under its domain reaches phones: any other server holds test data or a copy of the live one.
		const live = (yield* Installed) && Option.isSome((yield* Origins).domain)
		const signer = Option.filter(Option.all({keyId, privateKey, teamId}), Function.constant(live))
		if (Option.isNone(signer)) {
			yield* Effect.logWarning(
				'Pushes are off: this is not the installed app, or it has no domain, APNS_KEY, APNS_KEY_ID or APNS_TEAM_ID'
			)
		}
		const signingKey = yield* Effect.cached(
			Effect.gen(function* () {
				const found = yield* Effect.fromOption(signer)
				const der = yield* found.privateKey.pipe(
					Redacted.value,
					String.replaceAll(/-----[^-]+-----|\\n|\s/gu, ''),
					Base64.decode,
					Effect.fromResult
				)
				return yield* Jwk.importPkcs8(Redacted.make(der), 'ES256', {kid: found.keyId})
			})
		)
		// A retryable answer is replayed for the same push until Apple can take it again; only Apple's 429, its limit on one device token or channel, holds every push to that destination.
		const retrying = yield* Cache.makeWith<string, ApnsAnswer>(() => Effect.never, {
			capacity: 1024,
			timeToLive: exit =>
				Exit.match(exit, {
					onFailure: Function.constant(0),
					onSuccess: answer => (answer.status >= 500 ? Duration.minutes(15) : Duration.seconds(30))
				})
		})
		// Apple accepts a provider token for an hour and refuses one renewed more than every twenty minutes.
		const [providerToken, renewProviderToken] = yield* pipe(
			Effect.gen(function* () {
				const now = yield* DateTime.now
				const found = yield* Effect.fromOption(signer)
				return yield* Jws.sign(
					new TextEncoder().encode(yield* Schema.encodeEffect(JwtClaims)({iat: now, iss: found.teamId})),
					yield* signingKey,
					{kid: found.keyId}
				)
			}),
			asApnsError('The APNs key could not sign a token.'),
			Effect.cachedInvalidateWithTTL(exit =>
				Exit.match(exit, {onFailure: Function.constant(0), onSuccess: Function.constant('40 minutes')})
			)
		)
		const oversized = Effect.fnUntraced(function* (request: HttpClientRequest.HttpClientRequest) {
			if (!Predicate.isTagged(request.body, 'Uint8Array')) return Option.none()
			const answer = tooLargeAnswer(request.body.contentLength)
			if (Option.isSome(answer)) {
				yield* Effect.logWarning(`An APNs payload of ${request.body.contentLength} bytes was not sent`)
			}
			return answer
		})
		// One destination's sends take turns, so a 429 one meets is seen by the next.
		const destinationLock = yield* keyedLock<string>()
		const exchange = Effect.fnUntraced(function* (request: HttpClientRequest.HttpClientRequest, token: string) {
			return yield* client.execute(HttpClientRequest.setHeader(request, 'authorization', `bearer ${token}`)).pipe(
				// Apple is not a caller of ours: its request carries no trace context.
				Effect.provideService(HttpClient.TracerPropagationEnabled, false),
				Effect.provideService(HttpClient.TracerDisabledWhen, outgoing => String.includes(outgoing.url, '/3/device/')),
				Effect.map(response => ({
					channel: Option.fromNullishOr(response.headers['apns-channel-id']),
					reason: HttpClientResponse.schemaBodyJson(Schema.Struct({reason: Schema.String}))(response).pipe(
						Effect.map(Struct.get('reason')),
						Effect.option
					),
					status: response.status
				})),
				readReply
			)
		})
		// An expired provider token is refused before Apple delivers anything, so the push is sent once more on a renewed one; concurrent sends that met it renew it once.
		const signedExchange = Effect.fnUntraced(function* (request: HttpClientRequest.HttpClientRequest) {
			const token = Redacted.value(yield* providerToken)
			const reply = yield* exchange(request, token)
			if (!Option.contains(reply.reason, 'ExpiredProviderToken')) return reply
			if (Redacted.value(yield* providerToken) === token) yield* renewProviderToken
			return yield* exchange(request, Redacted.value(yield* providerToken))
		})
		const held = Effect.fnUntraced(function* (destination: string, identity: string) {
			const throttled = yield* Cache.getOption(retrying, destination)
			return yield* Option.isSome(throttled) ? Effect.succeed(throttled) : Cache.getOption(retrying, identity)
		})
		// `identity` names the push a failed answer is held for; `destination` the device or channel Apple's rate limit is held for.
		const send = Effect.fnUntraced(function* (
			request: HttpClientRequest.HttpClientRequest,
			destination: string,
			identity: string
		) {
			// A payload past Apple's limit is the payload's fault, answered before any hold.
			const tooLarge = Option.getOrUndefined(yield* oversized(request))
			if (Predicate.isNotUndefined(tooLarge)) return tooLarge
			return yield* destinationLock(
				destination,
				Effect.gen(function* () {
					const pending = Option.getOrUndefined(yield* held(destination, identity))
					if (Predicate.isNotUndefined(pending)) return pending
					const reply = yield* signedExchange(request)
					if (reply.status >= 300) {
						yield* Effect.logWarning(
							`APNs refused a push: ${reply.status} ${Option.getOrElse(reply.reason, Function.constant(''))}`
						)
					}
					const answer = apnsAnswer(reply)
					const key = answer.status === 429 ? destination : identity
					yield* ApnsAnswer.isAnyOf(['Retry'])(answer)
						? Cache.set(retrying, key, answer)
						: Cache.invalidate(retrying, identity)
					return answer
				})
			)
		})
		const createChannel = Effect.fn('Apns.createChannel')(function* (bundle: string) {
			const answer = yield* pipe(
				HttpClientRequest.post(`${hostsOf(bundle).channels}/1/apps/${hostsOf(bundle).app}/channels`),
				HttpClientRequest.bodyJson({'message-storage-policy': 1, 'push-type': 'LiveActivity'}),
				asApnsError('The channel request could not be written.'),
				Effect.flatMap(request => send(request, request.url, request.url))
			)
			return yield* pipe(answer.channel, Effect.fromOption, asApnsError(`APNs created no channel: ${answer.status}`))
		}, withSignature)
		// Only `Retry` leaves the channel to delete again; Apple's other answers are final.
		const deleteChannel = Effect.fn('Apns.deleteChannel')(function* (bundle: string, channel: string) {
			const request = HttpClientRequest.delete(`${hostsOf(bundle).channels}/1/apps/${hostsOf(bundle).app}/channels`, {
				headers: {'apns-channel-id': channel}
			})
			return yield* send(request, `${request.url} ${channel}`, `${request.url} ${channel}`)
		}, withSignature)
		function deviceRequest(
			target: Target,
			type: ApnsPushType,
			body: Payload,
			priority: ApnsPriority,
			collapseId: Option.Option<string>
		) {
			return pipe(
				HttpClientRequest.bodyJson(
					HttpClientRequest.post(deviceUrl(target), {
						headers: deviceHeaders(hostsOf(target.bundle).app, type, priority, collapseId)
					}),
					body
				),
				asApnsError('The device push request could not be written.')
			)
		}
		const sendToDevice = Effect.fn('Apns.sendToDevice')(
			(
				target: Target,
				type: Exclude<ApnsPushType, 'liveactivity'>,
				body: AlertPayload | BackgroundPayload,
				priority: ApnsPriority,
				collapseId: Option.Option<string>
			) =>
				Effect.flatMap(deviceRequest(target, type, body, priority, collapseId), request =>
					send(request, deviceUrl(target), pushId(request))
				),
			withSignature
		)
		// Attributes identify the booking, while the leg distinguishes its departure and arrival activities.
		const startKey = Effect.fnUntraced(function* (target: Target, leg: string, body: ActivityStart) {
			const attributes = yield* pipe(
				Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(body.aps.attributes),
				asApnsError('The activity attributes could not be written.')
			)
			return `start ${target.bundle} ${Redacted.value(target.token)} ${attributes} ${leg}`
		})
		function startRequest(target: Target, body: ActivityStart, channel: string) {
			return deviceRequest(
				target,
				'liveactivity',
				{
					...body,
					aps: {
						...Struct.omit(body.aps, ['relevance-score', 'timestamp']),
						'input-push-channel': channel,
						'relevance-score': body.aps['relevance-score'],
						timestamp: body.aps.timestamp
					}
				},
				10,
				Option.none()
			)
		}
		return {
			broadcast: Effect.fn('Apns.broadcast')(function* (
				bundle: string,
				channel: string,
				aps: ActivityState & {event: BroadcastEvent},
				priority: ApnsPriority,
				now: DateTime.Utc
			) {
				return yield* pipe(
					HttpClientRequest.post(`${hostsOf(bundle).devices}/4/broadcasts/apps/${hostsOf(bundle).app}`, {
						headers: {
							'apns-channel-id': channel,
							'apns-expiration': `${DateTime.toEpochSeconds(DateTime.addDuration(now, Duration.hours(8)))}`,
							'apns-priority': `${priority}`,
							'apns-push-type': 'liveactivity'
						}
					}),
					HttpClientRequest.bodyJson({aps}),
					asApnsError('The broadcast request could not be written.'),
					Effect.flatMap(request => send(request, `${request.url} ${channel}`, pushId(request)))
				)
			}, withSignature),
			createChannel,
			deleteChannel,
			enabled: Option.isSome(signer),
			sendToDevice,
			// Starts the activity on a channel the caller created and wrote down; deleting the channel is the caller's.
			startActivity: Effect.fn('Apns.startActivity')(function* (
				target: Target,
				leg: string,
				channel: string,
				body: ActivityStart
			) {
				return yield* send(
					yield* startRequest(target, body, channel),
					deviceUrl(target),
					yield* startKey(target, leg, body)
				)
			}, withSignature),
			// The answer a start gets without asking Apple: too large, for which no channel is created, or the retry it, or its device's rate limit, was given a moment ago.
			startHeld: Effect.fn('Apns.startHeld')(function* (target: Target, leg: string, body: ActivityStart) {
				// Without its channel id, which is all a start has before its channel exists.
				const tooLarge = yield* oversized(yield* startRequest(target, body, ''))
				if (Option.isSome(tooLarge)) return tooLarge
				return yield* held(deviceUrl(target), yield* startKey(target, leg, body))
			})
		}
	})
}) {
	static readonly readReply = readReply
	static readonly layer = Layer.effect(this, this.make)
}
