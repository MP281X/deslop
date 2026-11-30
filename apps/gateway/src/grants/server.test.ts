import {assert, it} from '@effect/vitest'

import {Deferred, Effect, Fiber, Ref} from 'effect'

import {ConnectionOAuthState} from './contract.ts'
import {Grants} from './server.ts'

import {ServerId} from '#connections/contract.ts'

const id = ServerId.make('provider')
const first = ConnectionOAuthState.make('first')
const second = ConnectionOAuthState.make('second')

it.effect(
	'a Connect published during an older exchange prevents that callback from saving credentials',
	Effect.fnUntraced(function* () {
		const signIns = yield* Grants.makeSignIns
		const tokensReady = yield* Deferred.make<void>()
		const saved = yield* Ref.make('')
		yield* signIns.publish(id, first)
		assert.isTrue(yield* signIns.isNewest(id, first))
		const completing = yield* Effect.forkChild(
			Effect.gen(function* () {
				yield* Deferred.await(tokensReady)
				return yield* signIns.commit(id, first, Ref.set(saved, 'older'))
			}),
			{startImmediately: true}
		)
		yield* signIns.publish(id, second)
		yield* Deferred.succeed(tokensReady, undefined)
		assert.isFalse(yield* Fiber.join(completing))
		assert.strictEqual(yield* Ref.get(saved), '')
		assert.isTrue(yield* signIns.commit(id, second, Ref.set(saved, 'newer')))
		assert.strictEqual(yield* Ref.get(saved), 'newer')
	}, Effect.scoped)
)

it.effect(
	'a Connect cannot publish between the final check and the credential write',
	Effect.fnUntraced(function* () {
		const signIns = yield* Grants.makeSignIns
		const writing = yield* Deferred.make<void>()
		const written = yield* Deferred.make<void>()
		yield* signIns.publish(id, first)
		const committing = yield* Effect.forkChild(
			signIns.commit(
				id,
				first,
				Effect.gen(function* () {
					yield* Deferred.succeed(writing, undefined)
					yield* Deferred.await(written)
				})
			)
		)
		yield* Deferred.await(writing)
		const publishing = yield* Effect.forkChild(signIns.publish(id, second), {startImmediately: true})
		assert.isTrue(yield* signIns.isNewest(id, first))
		yield* Deferred.succeed(written, undefined)
		assert.isTrue(yield* Fiber.join(committing))
		yield* Fiber.join(publishing)
		assert.isTrue(yield* signIns.isNewest(id, second))
	}, Effect.scoped)
)
