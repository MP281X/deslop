import {assert, it} from '@effect/vitest'

import {Array, Effect, MutableRef, Option, Predicate, Result, String} from 'effect'

// oxlint-disable-next-line @deslop/lint/test-boundaries -- which header names the caller is decided on the request itself, before any service answers.
import {
	Cookies,
	HttpClient,
	HttpClientResponse,
	HttpServerError,
	HttpServerRequest,
	HttpServerResponse
} from 'effect/http'

import {accountAnswer, signOutAtGateway} from './account.ts'
import {serverMiddleware} from './http.ts'
import {Origins, cookieDomain, originsOn} from './origins.ts'
import {namesTrace} from './rpc.ts'
import {fileAnswer, isStray} from './site.ts'
import {OpenTo} from './strangers.ts'

import {
	Account,
	AuthError,
	CLIENT_HEADER,
	PORT_HEADER,
	SESSION_COOKIE,
	SIGNED_IN_COOKIE,
	SIGNED_OUT_COOKIE,
	STATED_PORT_HEADER,
	UserId,
	signedInAs
} from '#shared/auth.ts'
import type {Access} from '#shared/auth.ts'

const KEPT = 'Max-Age=2592000; Domain=example.test; Path=/; Secure; SameSite=Lax'
const GONE = 'Max-Age=0; Domain=example.test; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Secure; SameSite=Lax'
const app = new URL('https://app.example.test')
const PUBLIC = originsOn('example.test', 'app')
const OWN_DOMAIN = originsOn('example.test', 'purcit-in-ostarie', Option.some('purcitinostarie.it'))
const LOCAL = Origins.of({app: new URL('http://localhost:5101'), domain: Option.none()})

// What an app behind the runtime is told of a request that reached the socket from `peer`: the status, and who the app reads as asking.
const seen = Effect.fnUntraced(function* (
	peer: string,
	headers: Readonly<Record<string, string>>,
	options: {readonly open?: Access; readonly origins?: Origins['Service']; readonly path?: string} = {}
) {
	const request = HttpServerRequest.fromWeb(
		new Request(new URL(options.path ?? '/', app), {headers: {host: app.host, ...headers}})
	)
	const response = yield* serverMiddleware(
		Effect.gen(function* () {
			const inner = yield* HttpServerRequest.HttpServerRequest
			// An app others than the admin open has their address in that header alone, which no record prints.
			assert.strictEqual(Option.isNone(inner.remoteAddress), (yield* OpenTo) !== 'admin')
			const port = inner.headers[PORT_HEADER]
			const caller = `${inner.headers[CLIENT_HEADER] ?? 'nobody'}${Predicate.isUndefined(port) ? '' : ` from ${port}`}`
			return HttpServerResponse.empty({headers: {seen: caller}, status: 200})
		})
	).pipe(
		Effect.provideService(OpenTo, options.open ?? 'admin'),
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
	['a call from this machine itself names nobody', '127.0.0.1', {[CLIENT_HEADER]: '100.64.0.1'}, 'nobody'],
	[
		'the proxy names the port',
		'127.0.0.1',
		{[STATED_PORT_HEADER]: 'HTTP/2.0 40000', 'x-forwarded-for': '203.0.113.4'},
		'203.0.113.4 from 40000'
	],
	[
		'not one of HTTP/3, which is no TCP port',
		'127.0.0.1',
		{[STATED_PORT_HEADER]: 'HTTP/3.0 40000', 'x-forwarded-for': '203.0.113.4'},
		'203.0.113.4'
	],
	[
		'nor one a caller made up',
		'127.0.0.1',
		{[STATED_PORT_HEADER]: '40000', 'x-forwarded-for': '203.0.113.4'},
		'203.0.113.4'
	],
	[
		'nor one under the name the apps read, which a proxy passes on',
		'127.0.0.1',
		{[PORT_HEADER]: 'HTTP/1.1 40000', 'x-forwarded-for': '203.0.113.4'},
		'203.0.113.4'
	],
	['nor one from a peer that is no proxy', '198.51.100.7', {[STATED_PORT_HEADER]: 'HTTP/1.1 40000'}, '198.51.100.7'],
	['nor one without a client', '127.0.0.1', {[STATED_PORT_HEADER]: 'HTTP/1.1 40000'}, 'nobody']
] as const)(
	'%s',
	Effect.fnUntraced(function* (call) {
		assert.strictEqual(yield* seen(call[1], call[2]), call[3])
		assert.strictEqual(yield* seen(call[1], call[2], {open: 'user'}), call[3])
		assert.strictEqual(yield* seen(call[1], call[2], {open: 'guest'}), call[3])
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

it.effect(
	'a sign-out hands Gateway the shared session alone, only for the app’s own page, and clears it in the browser',
	Effect.fnUntraced(function* () {
		// The address, the cookies and the origin Gateway was sent.
		const relayed = MutableRef.make(Array.empty<readonly unknown[]>())
		const status = MutableRef.make(303)
		const gateway = HttpClient.make(request =>
			Effect.sync(() => {
				MutableRef.update(relayed, Array.append([request.url, request.headers['cookie'], request.headers['origin']]))
				const cleared = HttpServerResponse.setCookieUnsafe(
					HttpServerResponse.empty({status: MutableRef.get(status)}),
					SESSION_COOKIE,
					'',
					{maxAge: 0}
				)
				return HttpClientResponse.fromWeb(request, HttpServerResponse.toWeb(cleared))
			})
		)
		function signOut(from: Readonly<Record<string, string>>) {
			const headers = {cookie: `${SESSION_COOKIE}=shared; draft=private`, ...from}
			return signOutAtGateway('https://gateway.example.test', app.origin).pipe(
				Effect.provideService(
					HttpServerRequest.HttpServerRequest,

					HttpServerRequest.fromWeb(new Request(app, {headers, method: 'POST'}))
				),
				Effect.provideService(HttpClient.HttpClient, gateway)
			)
		}
		for (const from of [{}, {origin: 'https://other.example.test'}, {origin: `${app.origin}.evil.test`}]) {
			assert.strictEqual((yield* signOut(from)).status, 403)
		}
		const answer = yield* signOut({origin: app.origin})
		assert.deepStrictEqual(MutableRef.get(relayed), [
			[
				'https://gateway.example.test/sign-out?next=https%3A%2F%2Fapp.example.test',
				`${SESSION_COOKIE}=shared`,
				'https://gateway.example.test'
			]
		])
		assert.strictEqual(answer.status, 204)
		assert.deepStrictEqual(Cookies.toSetCookieHeaders(answer.cookies), [`${SESSION_COOKIE}=; Max-Age=0`])
		// Any other answer leaves the browser signed in, and the page says so.
		MutableRef.set(status, 403)
		assert.strictEqual((yield* signOut({origin: app.origin})).status, 503)
	})
)

// What every app of this browser may show offline follows these cookies, so a wrong answer leaves a private page readable after a sign-out or takes reading away from someone signed in.
const BOTH = {[SIGNED_IN_COOKIE]: '1', [SIGNED_OUT_COOKIE]: '1'}

it.effect.each([
	[
		'a signed-in browser keeps its pages for as long as its session lasts unused',
		true,
		{},
		[`${SIGNED_IN_COOKIE}=github%3A1; ${KEPT}`]
	],
	[
		'a sign-out Gateway never heard stays one, though the session still opens the app',
		true,
		BOTH,
		[`${SIGNED_OUT_COOKIE}=1; ${KEPT}`]
	],
	[
		'a device let in without a session is neither',
		false,
		BOTH,
		[`${SIGNED_IN_COOKIE}=; ${GONE}`, `${SIGNED_OUT_COOKIE}=; ${GONE}`]
	],
	['nor told anything it never had', false, {}, []],
	['a session that ended leaves only the sign-out', 'SignIn', BOTH, [`${SIGNED_IN_COOKIE}=; ${GONE}`]],
	['a refusal too', 'Refused', BOTH, [`${SIGNED_IN_COOKIE}=; ${GONE}`]],
	['an outage changes nothing', 'Unavailable', BOTH, []]
] as const)(
	'%s',
	Effect.fnUntraced(function* (row) {
		const [, caller, cookies, expected] = row
		const answer = Predicate.isBoolean(caller)
			? Result.succeed(Account.make({id: UserId.make('github:1'), name: 'owner', signOut: caller}))
			: Result.fail(AuthError.make({message: 'No', reason: caller}))
		assert.deepStrictEqual(Cookies.toSetCookieHeaders((yield* accountAnswer(answer, cookies, PUBLIC)).cookies), [
			...expected
		])
		// Nobody signs in on a local install, whose address has no domain to share a cookie on.
		assert.deepStrictEqual(Cookies.toSetCookieHeaders((yield* accountAnswer(answer, cookies, LOCAL)).cookies), [])
		// An app on its own domain sets no cookies on Gateway's domain or on its TLD.
		assert.deepStrictEqual(Cookies.toSetCookieHeaders((yield* accountAnswer(answer, cookies, OWN_DOMAIN)).cookies), [])
	})
)

it('shares cookies only on Gateway’s domain, never on a local install or an app’s own domain', () => {
	assert.deepStrictEqual(cookieDomain(PUBLIC), Option.some('example.test'))
	assert.deepStrictEqual(
		cookieDomain(originsOn('example.test', 'app', Option.some('example.test'))),
		Option.some('example.test')
	)
	assert.deepStrictEqual(cookieDomain(OWN_DOMAIN), Option.none())
	assert.deepStrictEqual(cookieDomain(originsOn('example.test', 'app', Option.some('sub.other.it'))), Option.none())
	assert.deepStrictEqual(cookieDomain(LOCAL), Option.none())
})

it('a saved page opens only while a server says someone is signed in and nobody signed out since', () => {
	assert.deepStrictEqual(signedInAs({[SIGNED_IN_COOKIE]: 'github:1'}), Option.some('github:1'))
	for (const cookies of [BOTH, {}, {[SIGNED_IN_COOKIE]: ''}]) assert.isTrue(Option.isNone(signedInAs(cookies)))
})

it('takes the trace a caller names only by real ids', () => {
	const real = {spanId: String.repeat('1', 16), traceId: String.repeat('a', 32)}
	assert.isTrue(namesTrace(real))
	assert.isFalse(namesTrace({...real, traceId: String.repeat('a', 1_000_000)}))
	assert.isFalse(namesTrace({...real, spanId: '1'}))
	assert.isFalse(namesTrace({}))
})

it('takes every address but the home and declared pages for a stray, also one that is no URL', () => {
	const strays = ['/nope', '/nope/', '/nope?next=/', '//nope', '/.env']
	assert.deepStrictEqual(
		Array.filter(['/', '//', '/?from=a.link', '/index.html', ...strays], url => isStray(url)),
		strays
	)
	const cvStrays = ['/cv//', '/cv/more', '/cv2', '//cv', '/nope?next=/cv']
	assert.deepStrictEqual(
		Array.filter(['/', '/cv', '/cv/', '/CV', '/cv?print=1', ...cvStrays], url => isStray(url, ['/cv'])),
		cvStrays
	)
})

it.effect.each([
	['a name no file can have is one where nothing is', 'ENAMETOOLONG', 404],
	['nor is anything inside a file', 'ENOTDIR', 404],
	['a disk that fails is a failure', 'EIO', 500],
	['as is running out of open files', 'EMFILE', 500]
] as const)(
	'%s',
	Effect.fnUntraced(function* (row) {
		const [, code, status] = row

		const request = HttpServerRequest.fromWeb(new Request(app))
		const reason = new HttpServerError.InternalError({cause: {cause: {code}}, request})
		const answer = yield* fileAnswer(Effect.fail(new HttpServerError.HttpServerError({reason})))
		assert.strictEqual(answer.status, status)
	})
)
