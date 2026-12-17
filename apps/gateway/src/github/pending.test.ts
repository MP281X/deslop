import {NodeCrypto} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {Effect, Option, Redacted, Result} from 'effect'

import {TestClock} from 'effect/testing'

import {GitHubOAuthState, SignInParams} from './contract.ts'
import {pendingSignIns} from './pending.ts'

it.layer(NodeCrypto.layer)(test => {
	test.effect(
		'a started sign-in opens only under its own state and unaltered',
		Effect.fnUntraced(function* () {
			const pending = yield* pendingSignIns
			const state = GitHubOAuthState.make('state')
			const sealed = yield* pending.seal(
				state,
				SignInParams.make({app: Option.none(), next: 'https://gateway.example.test/'}),
				Redacted.make('verifier')
			)
			assert.equal(Redacted.value((yield* pending.open(state, sealed)).verifier), 'verifier')
			for (const opened of [
				pending.open(GitHubOAuthState.make('other'), sealed),
				pending.open(state, `${sealed}AAAA`),
				pending.open(state, '')
			]) {
				assert.isTrue(Result.isFailure(yield* Effect.result(opened)))
			}
		})
	)

	test.effect(
		'a sealed sign-in expires at ten minutes without expiring a later start',
		Effect.fnUntraced(function* () {
			const pending = yield* pendingSignIns
			const first = GitHubOAuthState.make('first')
			const second = GitHubOAuthState.make('second')
			const flow = SignInParams.make({app: Option.none(), next: 'https://gateway.example.test/'})
			const started = yield* pending.seal(first, flow, Redacted.make('first verifier'))
			yield* TestClock.adjust('1 minute')
			const later = yield* pending.seal(second, flow, Redacted.make('second verifier'))
			yield* TestClock.adjust('539 seconds')
			assert.equal(Redacted.value((yield* pending.open(first, started)).verifier), 'first verifier')
			yield* TestClock.adjust('1 second')
			assert.isTrue(Result.isFailure(yield* Effect.result(pending.open(first, started))))
			assert.equal(Redacted.value((yield* pending.open(second, later)).verifier), 'second verifier')
		})
	)
})
