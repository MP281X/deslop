import {NodeHttpClient} from '@effect/platform-node'

import {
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
	Schema,
	String,
	Struct,
	pipe
} from 'effect'

import {Signature} from 'effect/crypto'
import {Base64} from 'effect/encoding'
import {HttpClient, HttpClientError, HttpClientRequest, HttpClientResponse} from 'effect/http'
import {Jwk, Jws} from 'effect/jose'

import {Origins} from '#server/origins.ts'
import {Installed} from '#server/scratch.ts'
import {ApnsAnswer, ApnsError, apnsAnswer, deviceHeaders} from '#shared/apns.ts'
import type {ApnsPriority, ApnsPushType, ApnsToken} from '#shared/apns.ts'
import {DateTimeUtcFromSeconds} from '#shared/time.ts'

const JwtClaims = Schema.fromJsonString(Schema.Struct({iat: DateTimeUtcFromSeconds, iss: Schema.String}))

type Target = {bundle: string; token: Redacted.Redacted<ApnsToken>}
type Alert = string | {body: string; title: string}
type BroadcastEvent = typeof BroadcastEvent.Type
const BroadcastEvent = Schema.Literals(['update', 'end'])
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

// Only the server owns signing and transport; the shared token schema has no native dependencies.
export class Apns extends Context.Service<Apns>()('@deslop/runtime/server/apns', {
	make: Effect.gen(function* () {
		const keyId = yield* Config.option(Config.String('APNS_KEY_ID'))
		const teamId = yield* Config.option(Config.String('APNS_TEAM_ID'))
		const privateKey = yield* Config.option(Config.Redacted('APNS_KEY'))
		// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- exchange keeps Apple's status when only the reason stalls, under deadlines of its own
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
		// Apple accepts a provider token for an hour and refuses one renewed more than every twenty minutes.
		const [providerToken] = yield* pipe(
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
		const exchange = Effect.fnUntraced(
			function* (request: HttpClientRequest.HttpClientRequest, token: string) {
				const response = yield* client
					.execute(HttpClientRequest.setHeader(request, 'authorization', `bearer ${token}`))
					.pipe(
						// Each `Apns.*` call times this wait, and a device's address is its token.
						Effect.provideService(HttpClient.TracerDisabledWhen, Function.constTrue),
						Effect.timeout('20 seconds')
					)
				yield* Effect.annotateCurrentSpan('status', response.status)
				// Only a refusal has a reason, and one that stalls never costs the status.
				const refusal = yield* response.status < 300
					? Effect.succeedNone
					: HttpClientResponse.schemaBodyJson(Schema.Struct({reason: Schema.String}))(response).pipe(
							Effect.timeout('5 seconds'),
							Effect.option
						)
				return {
					channel: Option.fromNullishOr(response.headers['apns-channel-id']),
					reason: Option.map(refusal, Struct.get('reason')),
					status: response.status
				}
			},
			Effect.scoped,
			asApnsError('APNs did not answer.')
		)
		const send = Effect.fnUntraced(function* (request: HttpClientRequest.HttpClientRequest) {
			// Apple's limit for a notification's body: a larger one is answered without asking Apple.
			if (Predicate.isTagged(request.body, 'Uint8Array') && request.body.contentLength > 4096) {
				yield* Effect.logWarning(`An APNs payload of ${request.body.contentLength} bytes was not sent`)
				return ApnsAnswer.cases.TooLarge.make({
					channel: Option.none(),
					reason: Option.some('PayloadTooLarge'),
					status: 413
				})
			}
			const reply = yield* exchange(request, Redacted.value(yield* providerToken))
			if (reply.status >= 300) {
				yield* Effect.logWarning(
					`APNs refused a push: ${reply.status} ${Option.getOrElse(reply.reason, Function.constant(''))}`
				)
			}
			return apnsAnswer(reply)
		})
		const createChannel = Effect.fn('Apns.createChannel')(function* (bundle: string) {
			const answer = yield* pipe(
				HttpClientRequest.post(`${hostsOf(bundle).channels}/1/apps/${hostsOf(bundle).app}/channels`),
				HttpClientRequest.bodyJson({'message-storage-policy': 1, 'push-type': 'LiveActivity'}),
				asApnsError('The channel request could not be written.'),
				Effect.flatMap(send)
			)
			return yield* pipe(answer.channel, Effect.fromOption, asApnsError(`APNs created no channel: ${answer.status}`))
		}, withSignature)
		// Only `Retry` leaves the channel to delete again; Apple's other answers are final.
		const deleteChannel = Effect.fn('Apns.deleteChannel')(function* (bundle: string, channel: string) {
			return yield* send(
				HttpClientRequest.delete(`${hostsOf(bundle).channels}/1/apps/${hostsOf(bundle).app}/channels`, {
					headers: {'apns-channel-id': channel}
				})
			)
		}, withSignature)
		type Delivery = {readonly collapseId: Option.Option<string>; readonly priority: ApnsPriority}
		function deviceRequest(target: Target, type: ApnsPushType, body: Record<string, unknown>, delivery: Delivery) {
			return pipe(
				HttpClientRequest.bodyJson(
					HttpClientRequest.post(`${hostsOf(target.bundle).devices}/3/device/${Redacted.value(target.token)}`, {
						headers: deviceHeaders(hostsOf(target.bundle).app, type, delivery.priority, delivery.collapseId)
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
				delivery: Delivery
			) => Effect.flatMap(deviceRequest(target, type, body, delivery), send),
			withSignature
		)
		return {
			broadcast: Effect.fn('Apns.broadcast')(function* (
				bundle: string,
				channel: string,
				aps: ActivityState & {event: BroadcastEvent},
				delivery: {readonly now: DateTime.Utc; readonly priority: ApnsPriority}
			) {
				return yield* pipe(
					HttpClientRequest.post(`${hostsOf(bundle).devices}/4/broadcasts/apps/${hostsOf(bundle).app}`, {
						headers: {
							'apns-channel-id': channel,
							'apns-expiration': `${DateTime.toEpochSeconds(DateTime.addDuration(delivery.now, Duration.hours(8)))}`,
							'apns-priority': `${delivery.priority}`,
							'apns-push-type': 'liveactivity'
						}
					}),
					HttpClientRequest.bodyJson({aps}),
					asApnsError('The broadcast request could not be written.'),
					Effect.flatMap(send)
				)
			}, withSignature),
			createChannel,
			deleteChannel,
			enabled: Option.isSome(signer),
			sendToDevice,
			// Starts the activity on a channel the caller created and wrote down; deleting the channel is the caller's.
			startActivity: Effect.fn('Apns.startActivity')(function* (target: Target, channel: string, body: ActivityStart) {
				return yield* send(
					yield* deviceRequest(
						target,
						'liveactivity',
						{aps: {...body.aps, 'input-push-channel': channel}},
						{collapseId: Option.none(), priority: 10}
					)
				)
			}, withSignature)
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
