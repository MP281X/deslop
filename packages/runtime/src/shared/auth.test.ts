import {assert, it} from '@effect/vitest'

import {Effect, Fiber, Option, Ref} from 'effect'

import {TestClock} from 'effect/testing'

import {Account, AuthError, Caller, DEVELOPER, recheckUser, upgradeOnlyHeaders} from '#shared/auth.ts'

it('keeps identity headers and the session cookie from the upgrade request and drops them from frames', () => {
	assert.deepStrictEqual(
		upgradeOnlyHeaders([
			['cookie', 'session'],
			['x-deslop-client', '100.64.0.1'],
			['x-deslop-connection', 'one'],
			['x-deslop-frame', ''],
			['X-Deslop-Client', '100.64.0.2'],
			['x-deslop-connection', 'another'],
			['Cookie', 'frame-session'],
			['x-probe-caller', 'member']
		]),
		[
			['cookie', 'session'],
			['x-deslop-client', '100.64.0.1'],
			['x-deslop-connection', 'one'],
			['x-probe-caller', 'member']
		]
	)
	assert.deepStrictEqual(upgradeOnlyHeaders([['x-deslop-client', '100.64.0.1']]), [])
	assert.deepStrictEqual(
		upgradeOnlyHeaders([
			['x-deslop-frame', ''],
			['cookie', 'frame-session']
		]),
		[]
	)
})

const caller = Caller.make({
	account: Option.some(Account.make({id: DEVELOPER.id, name: DEVELOPER.name, signOut: false})),
	guest: Option.none(),
	kind: 'admin',
	owner: true
})
const named: Effect.Effect<Caller, AuthError> = Effect.succeed(caller)
const unavailable = Effect.fail(AuthError.make({message: 'Gateway is down', reason: 'Unavailable'}))
const refused = Effect.fail(AuthError.make({message: 'Not allowed', reason: 'Refused'}))

// A stream whose caller Gateway answers as the test sets it.
function openStream(answer: Ref.Ref<Effect.Effect<Caller, AuthError>>) {
	return Effect.forkChild(recheckUser(Effect.flatten(Ref.get(answer)), caller))
}

it.effect(
	'keeps a stream when Gateway answers again within fifteen minutes of its last answer',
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
	'ends a stream with temporarily unavailable once Gateway stays unreachable past fifteen minutes',
	Effect.fnUntraced(function* () {
		const answer = yield* Ref.make(named)
		const stream = yield* openStream(answer)
		yield* Ref.set(answer, unavailable)
		yield* TestClock.adjust('14 minutes')
		assert.isUndefined(stream.pollUnsafe())
		yield* TestClock.adjust('2 minutes')
		assert.deepStrictEqual((yield* Effect.flip(Fiber.join(stream))).reason, 'Unavailable')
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
		assert.deepStrictEqual((yield* Effect.flip(Fiber.join(stream))).reason, 'Unavailable')
	})
)

it.effect(
	'ends a stream at the next check when Gateway refuses its caller',
	Effect.fnUntraced(function* () {
		const answer = yield* Ref.make(named)
		const stream = yield* openStream(answer)
		yield* Ref.set(answer, refused)
		yield* TestClock.adjust('5 minutes')
		assert.deepStrictEqual((yield* Effect.flip(Fiber.join(stream))).reason, 'Refused')
	})
)

it('an AuthError cannot be made without saying why', () => {
	// `true` only while the constructor demands a reason; an error whose meaning sits in an empty field would make it `false`.
	assert.isTrue(true satisfies [{message: string}] extends [Parameters<typeof AuthError.make>[0]] ? false : true)
})

it.effect(
	'ends a stream at the next check when Gateway names the same person with other rights',
	Effect.fnUntraced(function* () {
		const answer = yield* Ref.make(named)
		const stream = yield* openStream(answer)
		yield* Ref.set(
			answer,
			Effect.succeed(Caller.make({account: caller.account, guest: Option.none(), kind: 'user', owner: false}))
		)
		yield* TestClock.adjust('5 minutes')
		assert.isTrue(Option.isSome((yield* Effect.flip(Fiber.join(stream))).readmit))
	})
)
