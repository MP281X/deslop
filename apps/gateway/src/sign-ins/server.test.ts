import {assert, it} from '@effect/vitest'

import {Array, ConfigProvider, DateTime, Effect, Layer, MutableRef, Option, Redacted, Result, Schema} from 'effect'

import {Headers} from 'effect/http'

import {Origins, originsOn} from '@deslop/runtime/server/origins'
import {AuthError, GitHubId, SESSION_COOKIE} from '@deslop/runtime/shared/auth'

import {SignIns, loginCookie} from './server.ts'

import {AppSignIn, GitHubOAuthState, GitHubUser, PendingSignIn, SignInParams} from '#github/contract.ts'
import {GitHub} from '#github/server.ts'
import {Sessions} from '#sessions/server.ts'

// Every browser signed in, by the name it was signed in with and whether its session still waits to be used.
const created = MutableRef.make(Array.empty<readonly [string, boolean]>())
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
				return Effect.succeed(GitHubUser.make({id: GitHubId.make(code === 'somebody' ? 2 : 1), login: 'person'}))
			},
			resume: (state, sealed) => {
				if (sealed !== state) {
					return Effect.fail(AuthError.make({message: 'The sign-in expired', reason: 'Invalid'}))
				}
				return Effect.map(DateTime.now, now =>
					PendingSignIn.start(
						SignInParams.make({
							app: Schema.decodeUnknownOption(AppSignIn)({app: state}),
							next: 'https://stash.example.test/'
						}),
						Redacted.make('verifier'),
						now
					)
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
					MutableRef.update(created, Array.append([browser.name, browser.unclaimed] as const))
					return 'secret'
				}),
			forget: secret =>
				Effect.sync(() => {
					MutableRef.update(forgotten, Array.append(secret))
				})
		})
	),
	Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({GITHUB_ADMINS: '1'}))),
	Layer.provide(Layer.succeed(Origins, originsOn('example.test', 'gateway')))
)

it.layer(layer)(test => {
	test.effect.each(AppSignIn.fields.app.literals)(
		'hands %s only to Gateway HTTPS, never a browser cookie, and a refusal or cancel there too',
		Effect.fnUntraced(function* (app) {
			const signIns = yield* SignIns
			const cookie = Headers.fromInput({cookie: `${loginCookie(app)}=${app}; ${loginCookie('second')}=second`})
			const result = yield* signIns.finish(new URLSearchParams({code: 'code', state: app}), cookie)
			assert.equal(result.target, `https://gateway.example.test/signed-in/${app}?session=secret`)
			assert.isTrue(Option.isNone(result.session))
			// It left in an address, so it must not outlive a minute there.
			assert.deepStrictEqual(Array.last(MutableRef.get(created)), Option.some(['person', true] as const))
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
				[signed.target, Option.map(signed.session, Redacted.value)],
				['https://stash.example.test/', Option.some('secret')]
			)
			assert.deepStrictEqual(Array.last(MutableRef.get(created)), Option.some(['person', false] as const))
			const refused = yield* signIns.finish(new URLSearchParams({code: 'refused', state: 'state'}), cookie)
			assert.deepStrictEqual(
				[refused.target, refused.session],
				[
					`https://gateway.example.test/?${new URLSearchParams({error: 'The sign-in expired; sign in again', next: 'https://stash.example.test/'})}`,
					Option.none()
				]
			)
			const cancelled = yield* signIns.finish(new URLSearchParams({error: 'access_denied', state: 'state'}), cookie)
			assert.deepStrictEqual(
				[cancelled.target, cancelled.session],
				[
					`https://gateway.example.test/?${new URLSearchParams({error: 'GitHub sign-in was cancelled', next: 'https://stash.example.test/'})}`,
					Option.none()
				]
			)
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
		'another GitHub account gets no session, on the web or in an app, and is told it has no access',
		Effect.fnUntraced(function* () {
			const signIns = yield* SignIns
			const before = MutableRef.get(created)
			const cookie = Headers.fromInput({cookie: `${loginCookie('state')}=state; ${loginCookie('stash')}=stash`})
			const web = yield* signIns.finish(new URLSearchParams({code: 'somebody', state: 'state'}), cookie)
			assert.deepStrictEqual(
				[web.session, new URL(web.target).searchParams.get('error')],
				[Option.none(), 'This account has no access']
			)
			const app = yield* signIns.finish(new URLSearchParams({code: 'somebody', state: 'stash'}), cookie)
			assert.strictEqual(
				app.target,
				`https://gateway.example.test/signed-in/stash?${new URLSearchParams({error: 'This account has no access'})}`
			)
			assert.isTrue(Option.isNone(app.session))
			assert.deepStrictEqual(MutableRef.get(created), before)
		})
	)
})
