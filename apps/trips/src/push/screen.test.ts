import {assert, it} from '@effect/vitest'

import {Deferred, Effect, Option, Queue, Stream} from 'effect'

import {TestClock} from 'effect/testing'

import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'

import {restoreActivities} from './screen.ts'

it.effect(
	'signing out ends a Live Activity restore that is still being tried again',
	Effect.fnUntraced(function* () {
		const sessions = yield* Queue.unbounded<Option.Option<number>>()
		const attempts = yield* Queue.unbounded<string>()
		const left = yield* Deferred.make<void>()
		yield* restoreActivities(
			Stream.fromQueue(sessions),
			Stream.ensuring(Stream.never, Deferred.succeed(left, undefined)),
			Effect.gen(function* () {
				yield* Queue.offer(attempts, 'asked')
				return yield* AuthError.make({message: 'Offline', reason: AuthReason.cases.Unavailable.make({})})
			}),
			() => Effect.void
		).pipe(Stream.runDrain, Effect.forkScoped)
		yield* Queue.offer(sessions, Option.some(1))
		yield* Queue.take(attempts)
		yield* Queue.offer(sessions, Option.none())
		yield* Deferred.await(left)
		yield* TestClock.adjust('5 minutes')
		assert.strictEqual(yield* Queue.size(attempts), 0)
	}, Effect.scoped)
)
