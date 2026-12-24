import {assert, it} from '@effect/vitest'

import {Effect, Fiber, Option, Ref} from 'effect'

import {TestClock} from 'effect/testing'

import {lastAnswers} from './listeners.ts'

const PAGE = Option.some({http: true, ui: true})

it.effect(
	'waits for a silent socket once, then shows its silence and asks again behind it, and asks a new socket on its port first',
	Effect.fnUntraced(function* () {
		const silent = yield* Ref.make(true)
		const asked = yield* lastAnswers(() =>
			Effect.flatMap(Ref.get(silent), waiting =>
				waiting ? Effect.delay(Effect.succeedNone, '700 millis') : Effect.succeed(PAGE)
			)
		)
		const first = yield* Effect.forkChild(asked(5101, 'a'), {startImmediately: true})
		yield* TestClock.adjust('699 millis')
		assert.isUndefined(first.pollUnsafe())
		yield* TestClock.adjust('1 millis')
		assert.isTrue(Option.isNone(yield* Fiber.join(first)))

		// The clock stands still, so neither look waits.
		yield* Ref.set(silent, false)
		assert.isTrue(Option.isNone(yield* asked(5101, 'a')))
		assert.deepStrictEqual(yield* asked(5101, 'b'), PAGE)
		// The next look, five seconds on.
		yield* TestClock.adjust('5 seconds')
		assert.deepStrictEqual(yield* asked(5101, 'a'), PAGE)
	}, Effect.scoped)
)
