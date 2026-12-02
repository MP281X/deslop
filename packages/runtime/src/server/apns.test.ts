import {assert, it} from '@effect/vitest'

import {
	Array,
	ConfigProvider,
	Context,
	Effect,
	Fiber,
	Layer,
	Option,
	Predicate,
	Redacted,
	Ref,
	String,
	pipe
} from 'effect'

import {SecureRandom, Signature} from 'effect/crypto'
// oxlint-disable-next-line @deslop/coding-standards/test-boundaries -- Only the canned response is returned; the client never sends a request.
import {HttpClient, HttpClientResponse, HttpServerResponse} from 'effect/http'
import {Jwk, Jws} from 'effect/jose'
import {TestClock} from 'effect/testing'

import {Apns} from './apns.ts'

import {ApnsToken} from '#shared/apns.ts'

const TARGET = {bundle: 'xyz.example.app.dev', token: Redacted.make(ApnsToken.make(String.repeat('0', 64)))}
const signing = Layer.provide(Signature.layerWebCrypto, SecureRandom.layerWebCrypto)

it.effect(
	'uses one twenty-second deadline for headers and a stalled APNs error body',
	Effect.fnUntraced(function* () {
		const cancelled = yield* Ref.make(false)
		const exchange = yield* Effect.forkChild(
			Apns.readReply(
				Effect.as(Effect.sleep('19 seconds'), {
					channel: Option.none(),
					reason: Effect.onInterrupt(Effect.never, () => Ref.set(cancelled, true)),
					status: 503
				})
			)
		)
		yield* TestClock.adjust('19 seconds')
		assert.isUndefined(exchange.pollUnsafe())
		yield* TestClock.adjust('1 second')
		assert.isDefined(exchange.pollUnsafe())
		assert.deepStrictEqual(yield* Fiber.join(exchange), {channel: Option.none(), reason: Option.none(), status: 503})
		assert.isTrue(yield* Ref.get(cancelled))
	})
)

it.layer(signing)(test =>
	test.effect(
		'signs the provider claims and sends a UTF-8 payload only through the byte limit',
		Effect.fnUntraced(function* () {
			const keys = yield* Jwk.generateKeyPair({algorithm: 'ES256'})
			const publicKey = yield* Jwk.importPublic(keys.publicKey, 'ES256')
			const pem = yield* Jwk.exportPkcs8(yield* Jwk.importPrivate(keys.privateKey, 'ES256'), {format: 'pem'})
			const outgoing = yield* Ref.make<readonly {bearer: string; bytes: number}[]>([])
			const stub = HttpClient.make(request => {
				const body: typeof request.body = request.body
				if (!Predicate.isTagged(body, 'Uint8Array')) return Effect.die('Expected an encoded payload')
				return pipe(
					outgoing,
					Ref.update(Array.append({bearer: request.headers['authorization'] ?? '', bytes: body.contentLength})),
					Effect.as(HttpClientResponse.fromWeb(request, HttpServerResponse.toWeb(HttpServerResponse.empty())))
				)
			})
			const config = ConfigProvider.layer(
				ConfigProvider.fromUnknown({APNS_KEY: Redacted.value(pem), APNS_KEY_ID: 'KEY', APNS_TEAM_ID: 'TEAM'})
			)
			const alert = String.repeat('é', 2038)
			yield* TestClock.adjust(1234)
			const apns = Context.get(
				yield* Layer.build(Layer.provide(Apns.layer, [Layer.succeed(HttpClient.HttpClient, stub), config])),
				Apns
			)
			assert.strictEqual((yield* apns.sendToDevice(TARGET, 'alert', {aps: {alert}}, 10))._tag, 'Accepted')
			assert.strictEqual((yield* apns.sendToDevice(TARGET, 'alert', {aps: {alert: `${alert}a`}}, 10))._tag, 'TooLarge')
			const sent = yield* Ref.get(outgoing)
			assert.lengthOf(sent, 1)
			assert.strictEqual(sent[0]?.bytes, 4096)
			const bearer = sent[0]?.bearer ?? ''
			assert.isTrue(String.startsWith(bearer, 'bearer '))
			const token = yield* Jws.verify(String.slice(bearer, 7), publicKey)
			assert.strictEqual(token.protectedHeader.alg, 'ES256')
			assert.strictEqual(token.protectedHeader.kid, 'KEY')
			assert.strictEqual(new TextDecoder().decode(token.payload), '{"iat":1,"iss":"TEAM"}')
		})
	)
)

it.effect(
	'keeps the success status and new channel ID without waiting for a body',
	Effect.fnUntraced(function* () {
		const exchange = yield* pipe(
			Effect.succeed({channel: Option.some('channel'), reason: Effect.never, status: 201}),
			Apns.readReply,
			Effect.forkChild
		)
		yield* TestClock.adjust(0)
		assert.isDefined(exchange.pollUnsafe())
		assert.deepStrictEqual(yield* Fiber.join(exchange), {
			channel: Option.some('channel'),
			reason: Option.none(),
			status: 201
		})
	})
)
