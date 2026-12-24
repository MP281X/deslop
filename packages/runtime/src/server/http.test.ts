import {assert, it} from '@effect/vitest'

import {Effect, Option} from 'effect'

// oxlint-disable-next-line @deslop/lint/test-boundaries -- which header names the caller is decided on the request itself, before any service answers.
import {HttpServerRequest, HttpServerResponse} from 'effect/http'

import {serverMiddleware} from './http.ts'
import {Origins} from './origins.ts'
import {Strangers} from './strangers.ts'

import {CLIENT_HEADER} from '#shared/auth.ts'

const app = new URL('https://app.example.test')
const PUBLIC = Origins.of({
	app,
	domain: Option.some({gateway: new URL('https://gateway.example.test'), traces: new URL('https://scope.example.test')})
})
const LOCAL = Origins.of({app: new URL('http://localhost:5101'), domain: Option.none()})

// What an app behind the runtime is told of a request that reached the socket from `peer`: the status, and who the app reads as asking.
const seen = Effect.fnUntraced(function* (
	peer: string,
	headers: Readonly<Record<string, string>>,
	options: {readonly origins?: Origins['Service']; readonly path?: string; readonly strangers?: boolean} = {}
) {
	const request = HttpServerRequest.fromWeb(
		// oxlint-disable-next-line @deslop/lint/test-boundaries -- the socket's address is on the request alone.
		new Request(new URL(options.path ?? '/', app), {headers: {host: app.host, ...headers}})
	)
	const response = yield* serverMiddleware(
		Effect.gen(function* () {
			const inner = yield* HttpServerRequest.HttpServerRequest
			// An app strangers open has their address in that header alone, which no record prints.
			assert.strictEqual(Option.isNone(inner.remoteAddress), yield* Strangers)
			return HttpServerResponse.empty({headers: {seen: inner.headers[CLIENT_HEADER] ?? 'nobody'}, status: 200})
		})
	).pipe(
		Effect.provideService(Strangers, options.strangers ?? false),
		Effect.provideService(HttpServerRequest.HttpServerRequest, request.modify({remoteAddress: Option.some(peer)})),
		Effect.provideService(Origins, options.origins ?? PUBLIC)
	)
	return response.status === 200 ? response.headers['seen'] : response.status
})

// Gateway lets in whoever this address names, so a caller must never choose it.
it.effect.each([
	['the proxy names the caller', '127.0.0.1', {'x-forwarded-for': '203.0.113.4'}, '203.0.113.4'],
	['a caller’s own entry before it is not read', '::1', {'x-forwarded-for': '100.64.0.1, 203.0.113.4'}, '203.0.113.4'],
	['nor is one from a peer that is no proxy', '198.51.100.7', {'x-forwarded-for': '100.64.0.1'}, '198.51.100.7'],
	['nor from a peer on the home network', '192.168.1.2', {'x-forwarded-for': '100.64.0.1'}, '192.168.1.2'],
	[
		'the header the apps read is never taken from outside',
		'198.51.100.7',
		{[CLIENT_HEADER]: '100.64.0.1'},
		'198.51.100.7'
	],
	[
		'nor through the proxy',
		'127.0.0.1',
		{[CLIENT_HEADER]: '100.64.0.1', 'x-forwarded-for': '203.0.113.4'},
		'203.0.113.4'
	],
	['a call from this machine itself names nobody', '127.0.0.1', {[CLIENT_HEADER]: '100.64.0.1'}, 'nobody']
] as const)(
	'%s',
	Effect.fnUntraced(function* (call) {
		assert.strictEqual(yield* seen(call[1], call[2]), call[3])
		assert.strictEqual(yield* seen(call[1], call[2], {strangers: true}), call[3])
	})
)

it.effect(
	'refuses another site’s page, except its telemetry, and a local install every name but its own',
	Effect.fnUntraced(function* () {
		const foreign = {origin: 'https://evil.test', 'x-forwarded-for': '203.0.113.4'}
		assert.strictEqual(yield* seen('127.0.0.1', foreign), 403)
		assert.strictEqual(yield* seen('127.0.0.1', {...foreign, origin: 'null'}), 403)
		// A sibling app's page is another site too: its cookie is the same.
		assert.strictEqual(
			yield* seen('127.0.0.1', {...foreign, origin: 'https://other.example.test', 'sec-fetch-site': 'same-site'}),
			403
		)
		assert.strictEqual(yield* seen('127.0.0.1', {...foreign, origin: app.origin}), '203.0.113.4')
		assert.strictEqual(yield* seen('127.0.0.1', foreign, {path: '/v1/traces?x=1'}), '203.0.113.4')
		assert.strictEqual(yield* seen('127.0.0.1', foreign, {path: '/v1/traces/../account'}), 403)
		// Everybody is the developer there, so a name an attacker points at this machine must not open it.
		assert.strictEqual(yield* seen('127.0.0.1', {host: 'rebind.evil.test'}, {origins: LOCAL}), 403)
		assert.strictEqual(yield* seen('127.0.0.1', {host: 'localhost:5101'}, {origins: LOCAL}), 'nobody')
	})
)
