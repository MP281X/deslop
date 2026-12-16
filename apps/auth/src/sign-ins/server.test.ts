import {NodeCrypto, NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {Array, DateTime, Effect, FileSystem, Layer, MutableRef, Option, Redacted, Result, Schema} from 'effect'

import {Headers} from 'effect/http'
import {TestClock} from 'effect/testing'

import {Origins} from '@deslop/runtime/server/origins'
import {layerDataStore} from '@deslop/runtime/server/store'
import {AuthError, AuthReason, GitHubId, SESSION_COOKIE, UserId} from '@deslop/runtime/shared/auth'
import type {IdentifyPurpose} from '@deslop/runtime/shared/auth'
import {SignedAccount} from '@deslop/runtime/shared/identity'

import {SignIns, loginCookie} from './server.ts'

import {AppSignIn, GitHubOAuthState, GitHubUser, PendingSignIn, SignInParams} from '#github/contract.ts'
import {pendingSignIns} from '#github/pending.ts'
import {GitHub} from '#github/server.ts'
import {Identity} from '#identity/server.ts'
import {Member} from '#people/contract.ts'
import {People} from '#people/server.ts'
import {Sessions} from '#sessions/server.ts'

const ID = UserId.make('github:2')
const member = {
	fullName: Option.none(),
	id: ID,
	name: 'person',
	requestedAt: Option.none(),
	since: Option.none(),
	status: Option.some('Allowed' as const),
	tailnet: false
}
export type Admission = typeof Admission.Type
export const Admission = Schema.Literals(['Denied', 'Member', 'Waiting'])

// A sealed login cookie stands in as its own state; the code `refused` is one GitHub turns down.
function layer(
	admission = MutableRef.make<Admission>('Member'),
	forgotten = MutableRef.make(Array.empty<string>()),
	purposes = MutableRef.make(Array.empty<IdentifyPurpose>())
) {
	return SignIns.layer.pipe(
		Layer.provide(
			pendingSignIns.pipe(
				Effect.map(pending =>
					Layer.mock(GitHub, {
						finish: code => {
							if (code === 'refused') {
								return Effect.fail(
									AuthError.make({
										message: 'The sign-in expired; sign in again',
										reason: AuthReason.cases.Failed.make({})
									})
								)
							}
							return Effect.succeed(GitHubUser.make({id: GitHubId.make(2), login: 'person', name: Option.none()}))
						},
						openWaiting: pending.openWaiting,
						resume: (state, sealed) => {
							if (sealed !== state) {
								return Effect.fail(
									AuthError.make({message: 'The sign-in expired', reason: AuthReason.cases.Failed.make({})})
								)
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
						sealWaiting: pending.sealWaiting,
						start: () =>
							Effect.succeed({sealed: 'sealed', state: GitHubOAuthState.make('state'), url: 'https://github.com/login'})
					})
				),
				Layer.unwrap,
				Layer.provide(NodeCrypto.layer)
			)
		),
		Layer.provide(
			Layer.mock(People, {find: () => Effect.succeedNone, register: () => Effect.succeed(Member.make(member))})
		),
		Layer.provide(
			Layer.mock(Sessions, {
				create: () => Effect.succeed('secret'),
				forget: secret => Effect.sync(() => MutableRef.update(forgotten, Array.append(secret)))
			})
		),
		Layer.provide(
			Layer.mock(Identity, {
				session: (_secret, purpose) => {
					MutableRef.update(purposes, Array.append(purpose))
					const role = MutableRef.get(admission)
					if (role === 'Denied') {
						return Effect.fail(AuthError.make({message: 'Not admitted', reason: AuthReason.cases.Refused.make({})}))
					}
					return Effect.succeed(
						SignedAccount.make({
							admin: false,
							fullName: member.fullName,
							id: ID,
							name: member.name,
							role,
							signOut: true
						})
					)
				}
			})
		),
		Layer.provide(
			Layer.unwrap(
				Effect.gen(function* () {
					return layerDataStore(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped())
				})
			)
		),
		Layer.provide(NodeServices.layer),
		Layer.provide(
			Layer.succeed(
				Origins,
				Origins.of({
					app: new URL('https://auth.example.test'),
					domain: Option.some({
						auth: new URL('https://auth.example.test'),
						gateway: new URL('https://gateway.example.test'),
						traces: new URL('https://scope.example.test')
					})
				})
			)
		)
	)
}

it.layer(layer())(test => {
	test.effect.each(AppSignIn.fields.app.literals)(
		'hands %s only to Auth HTTPS, never a browser cookie, and a refusal or cancel there too',
		Effect.fnUntraced(function* (app) {
			const signIns = yield* SignIns
			const cookie = Headers.fromInput({cookie: `${loginCookie(app)}=${app}; ${loginCookie('second')}=second`})
			const result = yield* signIns.finish(new URLSearchParams({code: 'code', state: app}), cookie)
			assert.equal(result.target, `https://auth.example.test/signed-in/${app}?session=secret`)
			assert.isTrue(Option.isNone(result.session))
			assert.equal(
				(yield* signIns.finish(new URLSearchParams({code: 'refused', state: app}), cookie)).target,
				`https://auth.example.test/signed-in/${app}?${new URLSearchParams({error: 'The sign-in expired; sign in again'})}`
			)
			assert.equal(
				(yield* signIns.finish(new URLSearchParams({error: 'access_denied', state: app}), cookie)).target,
				`https://auth.example.test/signed-in/${app}?${new URLSearchParams({error: 'GitHub sign-in was cancelled'})}`
			)
		})
	)

	test.effect(
		'browser sign-in sets a session; cancels, malformed callbacks, unknown apps and cross-site sign-out refuse',
		Effect.fnUntraced(function* () {
			const signIns = yield* SignIns
			const cookie = Headers.fromInput({cookie: `${loginCookie('state')}=state`})
			const signed = yield* signIns.finish(new URLSearchParams({code: 'code', state: 'state'}), cookie)
			assert.deepStrictEqual(
				[signed.target, Option.map(signed.session, Redacted.value)],
				['https://stash.example.test/', Option.some('secret')]
			)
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
			assert.equal(
				yield* signIns.signOut(new URLSearchParams(), Headers.fromInput({origin: 'https://auth.example.test'})),
				'https://gateway.example.test/'
			)
		})
	)
})

const admission = MutableRef.make<Admission>('Waiting')
const forgotten = MutableRef.make(Array.empty<string>())
const purposes = MutableRef.make(Array.empty<IdentifyPurpose>())

it.layer(layer(admission, forgotten, purposes))(test =>
	test.effect(
		'Gateway shows waiting sessions, and only the matching native flow can finish after approval',
		Effect.fnUntraced(function* () {
			const signIns = yield* SignIns
			const awaiting = yield* signIns.finish(
				new URLSearchParams({code: 'code', state: 'stash'}),
				Headers.fromInput({cookie: `${loginCookie('stash')}=stash`})
			)
			const browser = yield* signIns.finish(
				new URLSearchParams({code: 'code', state: 'state'}),
				Headers.fromInput({cookie: `${loginCookie('state')}=state`})
			)
			assert.equal(
				browser.target,
				`https://gateway.example.test/?${new URLSearchParams({next: 'https://stash.example.test/'})}`
			)
			assert.isTrue(Option.isSome(browser.session))
			const ownGateway = yield* signIns.finish(
				new URLSearchParams({code: 'code', state: 'gateway'}),
				Headers.fromInput({cookie: `${loginCookie('gateway')}=gateway`})
			)
			assert.equal(ownGateway.target, 'https://auth.example.test/signed-in/gateway?session=secret')
			assert.equal(awaiting.target, '/auth/github/wait?app=stash&state=stash')
			assert.isTrue(Option.isNone(awaiting.session))
			const sealed = Option.getOrThrow(awaiting.waiting)
			const headers = Headers.fromInput({
				cookie: `${loginCookie('stash')}=${sealed}; ${SESSION_COOKIE}=another-session`
			})
			const wait = signIns.wait(new URLSearchParams({app: 'stash', state: 'stash'}), headers)
			assert.isTrue(Option.isNone(yield* wait))
			assert.deepStrictEqual(MutableRef.get(purposes), ['verify', 'verify', 'verify', 'verify'])
			assert.isTrue(
				Result.isFailure(
					yield* Effect.result(signIns.wait(new URLSearchParams({app: 'deploy', state: 'stash'}), headers))
				)
			)
			MutableRef.set(admission, 'Member')
			assert.equal(
				Option.getOrUndefined(yield* wait)?.target,
				'https://auth.example.test/signed-in/stash?session=secret'
			)
			MutableRef.set(admission, 'Denied')
			assert.equal(
				new URL(Option.getOrThrow(yield* wait).target).searchParams.get('error'),
				'The sign-in was denied or expired; sign in again'
			)
			yield* TestClock.adjust('10 minutes')
			MutableRef.set(admission, 'Member')
			assert.equal(
				new URL(Option.getOrThrow(yield* wait).target).searchParams.get('error'),
				'The sign-in expired; sign in again'
			)
			assert.deepStrictEqual(MutableRef.get(forgotten), [])
			MutableRef.set(admission, 'Waiting')
			assert.equal(
				new URL(Option.getOrThrow(yield* wait).target).searchParams.get('error'),
				'The sign-in expired; sign in again'
			)
			assert.deepStrictEqual(MutableRef.get(forgotten), ['secret'])
		})
	)
)
