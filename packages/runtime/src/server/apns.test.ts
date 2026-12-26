import {assert, it} from '@effect/vitest'

import {
	Array,
	ConfigProvider,
	Context,
	Duration,
	Effect,
	Layer,
	Option,
	Predicate,
	Redacted,
	Ref,
	String,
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
				(yield* apns.sendToDevice(TARGET, 'alert', {aps: {alert}}, {collapseId: Option.none(), priority: 10}))._tag,
				'Accepted'
			)
			assert.strictEqual(
				(yield* apns.sendToDevice(
					TARGET,
					'alert',
					{aps: {alert: `${alert}a`}},
					{collapseId: Option.none(), priority: 10}
				))._tag,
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
