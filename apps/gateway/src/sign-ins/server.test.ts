import {assert, it} from '@effect/vitest'

import {Array, ConfigProvider, DateTime, Effect, Layer, MutableRef, Option, Redacted, Result, Schema} from 'effect'

import {Headers} from 'effect/http'

import {Origins, originsOn} from '@deslop/runtime/server/origins'
import {AuthError, CLIENT_HEADER, SESSION_COOKIE, noAccess} from '@deslop/runtime/shared/auth'

import {SignIns, loginCookie} from './server.ts'

import {GitHubId, GitHubOAuthState, GitHubUser, PendingSignIn, SignInApp} from '#github/contract.ts'
import {GitHub} from '#github/server.ts'
import {Guests} from '#guests/server.ts'
import {People} from '#people/server.ts'
import {Sessions} from '#sessions/server.ts'

// Whose account GitHub says a code is, the admin's unless it is here.
const ACCOUNTS: Readonly<Record<string, number>> = {'refused person': 3, somebody: 2}

// Every browser signed in, by the name it was signed in with, whether its session still waits to be used, and where from.
const created = MutableRef.make(Array.empty<readonly [string, boolean, Option.Option<string>]>())
// Who asked for access, and from where.
const asked = MutableRef.make(Array.empty<readonly string[]>())
const forgotten = MutableRef.make(Array.empty<string>())

// A sealed login cookie stands in as its own state. The code says who comes back from GitHub: the owner, somebody else or nobody.
const layer = SignIns.layer.pipe(
	Layer.provide(
		Layer.mock(GitHub, {
			finish: code => {
				if (code === 'refused') {
					return Effect.fail(AuthError.make({message: 'The sign-in expired; sign in again', reason: 'Invalid'}))
				}
				// A login says nothing of who it is: only the account's number does.
				return Effect.succeed(GitHubUser.make({id: GitHubId.make(ACCOUNTS[code] ?? 1), login: 'person'}))
			},
			resume: (state, sealed) => {
				if (sealed !== state) {
					return Effect.fail(AuthError.make({message: 'The sign-in expired', reason: 'Invalid'}))
				}
				return Effect.succeed(
					PendingSignIn.make({
						app: Schema.decodeUnknownOption(SignInApp)(state),
						expires: DateTime.makeUnsafe(0),
						next: 'https://stash.example.test/',
						verifier: Redacted.make('verifier')
					})
				)
			},
			start: () =>
				Effect.succeed({sealed: 'sealed', state: GitHubOAuthState.make('state'), url: 'https://github.com/login'})
		})
	),
	Layer.provide(
		Layer.mock(Sessions, {
			create: browser =>
				Effect.sync(() => {
					MutableRef.update(created, Array.append([browser.name, browser.unclaimed, browser.address] as const))
					return 'secret'
				}),
			forget: secret =>
				Effect.sync(() => {
					MutableRef.update(forgotten, Array.append(secret))
				})
		})
	),
	Layer.provide(
		Layer.mock(People, {
			ask: Effect.fnUntraced(function* (who: Parameters<People['Service']['ask']>[0]) {
				MutableRef.update(asked, Array.append([who.id, who.name, ...who.networks]))
				if (who.id === 'github:3') return yield* noAccess
			})
		})
	),
	Layer.provide(Layer.mock(Guests, {nameOf: cookie => Effect.succeedSome(cookie)})),
	Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({GITHUB_ADMINS: '1'}))),
	Layer.provide(Layer.succeed(Origins, originsOn('example.test', 'gateway')))
)

it.layer(layer)(test => {
	test.effect.each(SignInApp.literals)(
		'hands %s only to Gateway HTTPS, never a browser cookie, and a refusal or cancel there too',
		Effect.fnUntraced(function* (app) {
			const signIns = yield* SignIns
			const cookie = Headers.fromInput({cookie: `${loginCookie(app)}=${app}; ${loginCookie('second')}=second`})
			const result = yield* signIns.finish(new URLSearchParams({code: 'code', state: app}), cookie)
			assert.equal(result.target, `https://gateway.example.test/signed-in/${app}?session=secret`)
			assert.isTrue(Option.isNone(result.session))
			// It left in an address, so it must not outlive a minute there.
			assert.deepStrictEqual(Array.last(MutableRef.get(created)), Option.some(['person', true, Option.none()] as const))
			assert.equal(
				(yield* signIns.finish(new URLSearchParams({code: 'refused', state: app}), cookie)).target,
				`https://gateway.example.test/signed-in/${app}?${new URLSearchParams({error: 'The sign-in expired; sign in again'})}`
			)
			assert.equal(
				(yield* signIns.finish(new URLSearchParams({error: 'access_denied', state: app}), cookie)).target,
				`https://gateway.example.test/signed-in/${app}?${new URLSearchParams({error: 'GitHub sign-in was cancelled'})}`
			)
		})
	)

	test.effect(
		'browser sign-in sets a session; cancels, malformed callbacks, unknown apps and cross-site sign-out refuse',
		Effect.fnUntraced(function* () {
			const signIns = yield* SignIns
			const cookie = Headers.fromInput({cookie: '__Host-login-state=state'})
			const signed = yield* signIns.finish(new URLSearchParams({code: 'code', state: 'state'}), cookie)
			assert.deepStrictEqual(
				[signed.target, Option.map(signed.session, session => Redacted.value(session.secret))],
				['https://stash.example.test/', Option.some('secret')]
			)
			assert.deepStrictEqual(
				Array.last(MutableRef.get(created)),
				Option.some(['person', false, Option.none()] as const)
			)
			for (const failure of [
				{error: 'The sign-in expired; sign in again', query: 'code=refused'},
				// Of one sent twice, the first counts.
				{error: 'The sign-in expired; sign in again', query: 'code=refused&code=code'},
				{error: 'GitHub sign-in was cancelled', query: 'error=access_denied'}
			]) {
				const failed = yield* signIns.finish(new URLSearchParams(`${failure.query}&state=state`), cookie)
				assert.deepStrictEqual(
					[failed.target, failed.session],
					[
						`https://gateway.example.test/?${new URLSearchParams({error: failure.error, next: 'https://stash.example.test/'})}`,
						Option.none()
					]
				)
			}
			for (const query of ['error=access_denied', 'error=access_denied&state=other', 'code=code&state=other']) {
				const result = yield* Effect.result(signIns.finish(new URLSearchParams(query), cookie))
				assert.isTrue(Result.isFailure(result))
				if (Result.isFailure(result)) assert.equal(result.failure._tag, 'AuthError')
			}
			assert.isTrue(Result.isFailure(yield* Effect.result(signIns.start(new URLSearchParams({app: 'evil'})))))
			for (const origin of ['https://evil.test', 'null', '']) {
				assert.isTrue(
					Result.isFailure(
						yield* Effect.result(
							signIns.signOut(new URLSearchParams(), Headers.fromInput({cookie: `${SESSION_COOKIE}=secret`, origin}))
						)
					)
				)
			}
			const origin = 'https://gateway.example.test'
			assert.equal(yield* signIns.signOut(new URLSearchParams(), Headers.fromInput({origin})), `${origin}/`)
			assert.deepStrictEqual(MutableRef.get(forgotten), [])
			yield* signIns.signOut(new URLSearchParams(), Headers.fromInput({cookie: `${SESSION_COOKIE}=secret`, origin}))
			assert.deepStrictEqual(MutableRef.get(forgotten), ['secret'])
			// A link of an app's sign-in that a browser opened, and one that brought only a refusal.
			yield* signIns.spend(new URLSearchParams({session: 'link'}))
			yield* signIns.spend(new URLSearchParams({error: 'GitHub sign-in was cancelled'}))
			assert.deepStrictEqual(MutableRef.get(forgotten), ['secret', 'link'])
		})
	)

	test.effect(
		'another GitHub account asks for access by signing in, and one the admin refused gets no session anywhere',
		Effect.fnUntraced(function* () {
			const signIns = yield* SignIns
			const cookie = Headers.fromInput({
				[CLIENT_HEADER]: '2001:db8:1:2::7',
				cookie: `${loginCookie('state')}=state; ${loginCookie('stash')}=stash`
			})
			const web = yield* signIns.finish(new URLSearchParams({code: 'somebody', state: 'state'}), cookie)
			assert.isTrue(Option.isSome(web.session))
			assert.deepStrictEqual(
				Array.last(MutableRef.get(asked)),
				Option.some(['github:2', 'person', '2001:db8:1:2::/64', '2001:db8:1::/48'])
			)
			// Where from is kept of the admin alone.
			assert.deepStrictEqual(
				Array.last(MutableRef.get(created)),
				Option.some(['person', false, Option.none()] as const)
			)
			yield* signIns.finish(new URLSearchParams({code: 'code', state: 'state'}), cookie)
			assert.deepStrictEqual(
				Array.last(MutableRef.get(created)),
				Option.some(['person', false, Option.some('2001:db8:1:2::7')] as const)
			)
			const before = MutableRef.get(created)
			const refused = yield* signIns.finish(new URLSearchParams({code: 'refused person', state: 'state'}), cookie)
			assert.deepStrictEqual(
				[refused.session, new URL(refused.target).searchParams.get('error')],
				[Option.none(), 'This account has no access']
			)
			const app = yield* signIns.finish(new URLSearchParams({code: 'refused person', state: 'stash'}), cookie)
			assert.strictEqual(
				app.target,
				`https://gateway.example.test/signed-in/stash?${new URLSearchParams({error: 'This account has no access'})}`
			)
			assert.isTrue(Option.isNone(app.session))
			assert.deepStrictEqual(MutableRef.get(created), before)
		})
	)
})
