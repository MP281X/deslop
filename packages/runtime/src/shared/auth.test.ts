import {assert, it} from '@effect/vitest'

import {Effect, Fiber, Option, Ref} from 'effect'

import {TestClock} from 'effect/testing'

import {AuthError, AuthReason, DEVELOPER, recheckUser, upgradeOnlyHeaders} from '#shared/auth.ts'
import type {User} from '#shared/auth.ts'

it('keeps identity headers and the session cookie from the upgrade request and drops them from frames', () => {
	assert.deepStrictEqual(
		upgradeOnlyHeaders([
			['cookie', 'session'],
			['x-deslop-client', '100.64.0.1'],
			['x-deslop-frame', ''],
			['X-Deslop-Client', '100.64.0.2'],
			['x-deslop-user', 'github:1'],
			['Cookie', 'frame-session'],
			['x-probe-caller', 'member']
		]),
		[
			['cookie', 'session'],
			['x-deslop-client', '100.64.0.1'],
			['x-probe-caller', 'member']
		]
	)
	assert.deepStrictEqual(upgradeOnlyHeaders([['x-deslop-user', 'github:1']]), [])
	assert.deepStrictEqual(
		upgradeOnlyHeaders([
			['x-deslop-frame', ''],
			['cookie', 'frame-session']
		]),
		[]
	)
})

const named: Effect.Effect<User, AuthError> = Effect.succeed(DEVELOPER)
const unavailable = Effect.fail(
	AuthError.make({cause: Option.none(), message: 'Auth is down', reason: AuthReason.cases.Unavailable.make({})})
)
const refused = Effect.fail(
	AuthError.make({cause: Option.none(), message: 'Not allowed', reason: AuthReason.cases.Refused.make({})})
)

// A stream whose caller Auth answers as the test sets it.
function openStream(answer: Ref.Ref<Effect.Effect<User, AuthError>>) {
	return Effect.forkChild(recheckUser(Effect.flatten(Ref.get(answer)), DEVELOPER))
}

it.effect(
	'keeps a stream when Auth answers again within fifteen minutes of its last answer',
	Effect.fnUntraced(function* () {
		const answer = yield* Ref.make(named)
		const stream = yield* openStream(answer)
		yield* Ref.set(answer, unavailable)
		yield* TestClock.adjust('14 minutes')
		yield* Ref.set(answer, named)
		yield* TestClock.adjust('21 minutes')
		assert.isUndefined(stream.pollUnsafe())
		yield* Fiber.interrupt(stream)
	})
)

it.effect(
	'ends a stream with temporarily unavailable once Auth stays unreachable past fifteen minutes',
	Effect.fnUntraced(function* () {
		const answer = yield* Ref.make(named)
		const stream = yield* openStream(answer)
		yield* Ref.set(answer, unavailable)
		yield* TestClock.adjust('14 minutes')
		assert.isUndefined(stream.pollUnsafe())
		yield* TestClock.adjust('2 minutes')
		assert.deepStrictEqual((yield* Effect.flip(Fiber.join(stream))).reason._tag, 'Unavailable')
	})
)

it.effect(
	'ends a stream fifteen minutes after its last answer even when each check takes ten seconds to fail',
	Effect.fnUntraced(function* () {
		const answer = yield* Ref.make(named)
		const stream = yield* openStream(answer)
		yield* Ref.set(answer, Effect.andThen(Effect.sleep('10 seconds'), unavailable))
		yield* TestClock.adjust('899 seconds')
		assert.isUndefined(stream.pollUnsafe())
		yield* TestClock.adjust('1 second')
		assert.isDefined(stream.pollUnsafe())
		assert.deepStrictEqual((yield* Effect.flip(Fiber.join(stream))).reason._tag, 'Unavailable')
	})
)

it.effect(
	'ends a stream at the next check when Auth refuses its caller',
	Effect.fnUntraced(function* () {
		const answer = yield* Ref.make(named)
		const stream = yield* openStream(answer)
		yield* Ref.set(answer, refused)
		yield* TestClock.adjust('5 minutes')
		assert.deepStrictEqual((yield* Effect.flip(Fiber.join(stream))).reason._tag, 'Refused')
	})
)

it('an AuthError cannot be made without saying why', () => {
	// `true` only while the constructor demands a reason; an error whose meaning sits in an empty field would make it `false`.
	assert.isTrue(
		true satisfies [{cause: Option.Option<unknown>; message: string}] extends [Parameters<typeof AuthError.make>[0]]
			? false
			: true
	)
})
