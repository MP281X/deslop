import {assert, it} from '@effect/vitest'

import {
	Array,
	ConfigProvider,
	Context,
	Duration,
	Effect,
	Fiber,
	Function,
	Layer,
	Option,
	Predicate,
	Redacted,
	Ref,
	String,
	Struct,
	pipe
} from 'effect'

import {SecureRandom, Signature} from 'effect/crypto'
import {HttpClient, HttpClientResponse, HttpServerResponse} from 'effect/http'
import {Jwk, Jws} from 'effect/jose'
import {TestClock} from 'effect/testing'

import {Apns} from './apns.ts'
import {Origins} from './origins.ts'
import {Installed} from './scratch.ts'

import {ApnsError, ApnsToken} from '#shared/apns.ts'

const TARGET = {bundle: 'xyz.example.app.dev', token: Redacted.make(ApnsToken.make(String.repeat('0', 64)))}
const layerLive = Layer.succeed(
	Origins,
	Origins.of({
		app: new URL('https://app.example.test'),
		domain: Option.some({
			gateway: new URL('https://gateway.example.test'),
			traces: new URL('https://scope.example.test')
		})
	})
)
const layerInstalled = Layer.succeed(Installed, true)
const signing = Layer.provide(Signature.layerWebCrypto, SecureRandom.layerWebCrypto)

type Reply = {readonly reason: Option.Option<string>; readonly status: number}

function reply(status: number, reason: Option.Option<string> = Option.none()) {
	return {reason, status} satisfies Reply
}

// Apns over a stub Apple that answers each request with the next of `replies`, then accepts; `outgoing` is what was sent.
const scripted = Effect.fnUntraced(function* (replies: readonly Reply[]) {
	const keys = yield* Jwk.generateKeyPair({algorithm: 'ES256'})
	const pem = yield* Jwk.exportPkcs8(yield* Jwk.importPrivate(keys.privateKey, 'ES256'), {format: 'pem'})
	const queue = yield* Ref.make(replies)
	const outgoing = yield* Ref.make<readonly string[]>([])
	const stub = HttpClient.make(request =>
		Ref.update(outgoing, Array.append(request.headers['authorization'] ?? '')).pipe(
			Effect.andThen(Ref.getAndUpdate(queue, Array.drop(1))),
			Effect.map(pending => {
				const found = Option.getOrElse(Array.head(pending), Function.constant(reply(200)))
				return HttpClientResponse.fromWeb(
					request,
					HttpServerResponse.toWeb(
						Option.match(found.reason, {
							onNone: Function.constant(HttpServerResponse.empty({status: found.status})),
							onSome: reason => HttpServerResponse.jsonUnsafe({reason}, {status: found.status})
						})
					)
				)
			})
		)
	)
	const config = ConfigProvider.layer(
		ConfigProvider.fromUnknown({APNS_KEY: Redacted.value(pem), APNS_KEY_ID: 'KEY', APNS_TEAM_ID: 'TEAM'})
	)
	return {
		apns: Context.get(
			yield* Layer.build(
				Layer.provide(Apns.layer, [Layer.succeed(HttpClient.HttpClient, stub), config, layerLive, layerInstalled])
			),
			Apns
		),
		outgoing
	}
})

it.effect(
	'a copy of the live app that holds the push key reaches no phone',
	Effect.fnUntraced(function* () {
		const apns = Context.get(
			yield* Layer.build(
				Layer.provide(Apns.layer, [
					Layer.succeed(HttpClient.HttpClient, HttpClient.make(Effect.die)),
					ConfigProvider.layer(ConfigProvider.fromUnknown({APNS_KEY: 'key', APNS_KEY_ID: 'KEY', APNS_TEAM_ID: 'TEAM'})),
					layerLive,
					signing
				])
			),
			Apns
		)
		assert.isFalse(apns.enabled)
		assert.instanceOf(yield* Effect.flip(apns.deleteChannel(TARGET.bundle, 'channel')), ApnsError)
	})
)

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
			yield* TestClock.adjust(Duration.millis(1234))
			const apns = Context.get(
				yield* Layer.build(
					Layer.provide(Apns.layer, [Layer.succeed(HttpClient.HttpClient, stub), config, layerLive, layerInstalled])
				),
				Apns
			)
			assert.strictEqual(
				(yield* apns.sendToDevice(TARGET, 'alert', {aps: {alert}}, 10, Option.none()))._tag,
				'Accepted'
			)
			assert.strictEqual(
				(yield* apns.sendToDevice(TARGET, 'alert', {aps: {alert: `${alert}a`}}, 10, Option.none()))._tag,
				'TooLarge'
			)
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
		yield* TestClock.adjust(Duration.zero)
		assert.isDefined(exchange.pollUnsafe())
		assert.deepStrictEqual(yield* Fiber.join(exchange), {
			channel: Option.some('channel'),
			reason: Option.none(),
			status: 201
		})
	})
)

it.layer(signing)(test => {
	test.effect(
		'holds a failed push by its payload, and a whole device only for its 429, yet still rejects an oversized one',
		Effect.fnUntraced(function* () {
			const stub = yield* scripted([reply(503), reply(200), reply(429, Option.some('TooManyRequests'))])
			const other = {...TARGET, token: Redacted.make(ApnsToken.make(String.repeat('1', 64)))}
			function alert(target: typeof TARGET, text: string) {
				return Effect.map(
					stub.apns.sendToDevice(target, 'alert', {aps: {alert: text}}, 10, Option.none()),
					Struct.get('_tag')
				)
			}
			// A 503 holds that alert, never another one to the same device.
			assert.deepStrictEqual(
				[
					yield* alert(TARGET, 'first'),
					yield* alert(TARGET, 'second'),
					yield* alert(TARGET, 'first'),
					yield* alert(TARGET, String.repeat('a', 5000)),
					Option.map(
						yield* stub.apns.startHeld(TARGET, 'departure', {
							aps: {
								alert: 'small',
								attributes: {url: 'day'},
								'attributes-type': 'Trip',
								'content-state': {},
								event: 'start',
								timestamp: 1
							}
						}),
						Struct.get('_tag')
					)
				],
				['Retry', 'Accepted', 'Retry', 'TooLarge', Option.none()]
			)
			assert.lengthOf(yield* Ref.get(stub.outgoing), 2)
			// Apple's 429 limits the device token: every push to it waits, while other devices and oversized pushes do not.
			assert.deepStrictEqual(
				[
					yield* alert(other, 'third'),
					yield* alert(other, 'fourth'),
					yield* alert(other, String.repeat('a', 5000)),
					yield* alert(TARGET, 'fifth')
				],
				['Retry', 'Retry', 'TooLarge', 'Accepted']
			)
			assert.lengthOf(yield* Ref.get(stub.outgoing), 4)
			// 429 holds for thirty seconds and 5xx for fifteen minutes, as before.
			yield* TestClock.adjust('31 seconds')
			assert.deepStrictEqual([yield* alert(other, 'fourth'), yield* alert(TARGET, 'first')], ['Accepted', 'Retry'])
			yield* TestClock.adjust('15 minutes')
			assert.strictEqual(yield* alert(TARGET, 'first'), 'Accepted')
			assert.lengthOf(yield* Ref.get(stub.outgoing), 6)
		})
	)

	test.effect(
		'sends once more on a renewed token after an expired one, and holds nothing',
		Effect.fnUntraced(function* () {
			const stub = yield* scripted([reply(403, Option.some('ExpiredProviderToken'))])
			const answer = yield* stub.apns.sendToDevice(TARGET, 'alert', {aps: {alert: 'hello'}}, 10, Option.none())
			assert.strictEqual(answer._tag, 'Accepted')
			const sent = yield* Ref.get(stub.outgoing)
			assert.lengthOf(sent, 2)
			assert.notStrictEqual(sent[0], sent[1])
			assert.strictEqual(
				(yield* stub.apns.sendToDevice(TARGET, 'alert', {aps: {alert: 'hello'}}, 10, Option.none()))._tag,
				'Accepted'
			)
			assert.strictEqual((yield* Ref.get(stub.outgoing))[2], sent[1])
		})
	)
})
