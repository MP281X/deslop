import {assert, it} from '@effect/vitest'

import {Array, Deferred, Effect, MutableRef, Option, Queue, Stream, String, SubscriptionRef} from 'effect'

import {TestClock} from 'effect/testing'

import type {ApnsToken} from '@deslop/runtime/shared/apns'
import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'

import {registerPhone} from './push/screen.ts'
import type {PushPhone} from './push/screen.ts'

import {finishBookingImage} from '#flights/screen.ts'
import {PhoneId} from '#push/contract.ts'

it.effect(
	'answers at the import deadline while a native save is pending and deletes the late JPEG without reading it',
	Effect.fnUntraced(function* () {
		const saving = yield* Deferred.make<void>()
		const removed = yield* Deferred.make<string>()
		const answered = yield* Deferred.make<string>()
		const reads = MutableRef.make(0)
		const conversion = Effect.acquireUseRelease(
			Effect.andThen(Deferred.succeed(saving, undefined), Effect.delay(Effect.succeed('booking.jpg'), '250 millis')),
			file =>
				Effect.as(
					Effect.sync(() => MutableRef.incrementAndGet(reads)),
					file
				),
			file => Deferred.succeed(removed, file)
		)
		yield* finishBookingImage(conversion).pipe(
			Effect.timeoutOrElse({duration: '40 millis', orElse: () => Effect.succeed('deadline')}),
			Effect.flatMap(reply => Deferred.succeed(answered, reply)),
			Effect.forkChild
		)
		yield* Deferred.await(saving)
		yield* TestClock.adjust('39 millis')
		const early = yield* Deferred.isDone(answered)
		yield* TestClock.adjust('1 millis')
		const onTime = yield* Deferred.isDone(answered)
		const removedAtDeadline = yield* Deferred.isDone(removed)
		yield* TestClock.adjust('210 millis')
		assert.isFalse(early)
		assert.isTrue(onTime)
		assert.strictEqual(yield* Deferred.await(answered), 'deadline')
		assert.isFalse(removedAtDeadline)
		assert.isTrue(yield* Deferred.isDone(removed))
		assert.strictEqual(yield* Deferred.await(removed), 'booking.jpg')
		assert.strictEqual(MutableRef.get(reads), 0)
	})
)

const PHONE = {bundle: 'xyz.mp281x.trips.dev', phone: PhoneId.make('phone')} satisfies PushPhone
const FIRST = String.repeat('a', 64)
const NEXT = String.repeat('b', 64)
const DROP = AuthError.make({
	cause: Option.none(),
	message: 'The connection dropped',
	reason: AuthReason.cases.Unavailable.make({})
})
const DENIAL = AuthError.make({cause: Option.none(), message: 'Refused', reason: AuthReason.cases.Refused.make({})})

const handset = Effect.gen(function* () {
	const alerts = yield* Queue.unbounded<{value: unknown}>()
	const starts = yield* Queue.unbounded<{value: unknown}>()
	const recovered = yield* Queue.unbounded<void>()
	const signedIn = yield* SubscriptionRef.make(Option.some(1))
	const acks = yield* Queue.unbounded<ApnsToken>()
	const source = {alerts: Stream.fromQueue(alerts), device: Effect.succeed(PHONE), starts: Stream.fromQueue(starts)}
	return {
		acks,
		alerts,
		earned: (register: Parameters<typeof registerPhone<AuthError, never, never>>[3]) =>
			Stream.runForEach(
				registerPhone(source, SubscriptionRef.changes(signedIn), Stream.fromQueue(recovered), register),
				token => Queue.offer(acks, token)
			),
		recovered,
		signedIn,
		starts
	}
})

it.effect(
	'ignores a bad event and retries the unchanged token once after four drops and a healthy foreground',
	Effect.fnUntraced(function* () {
		const phone = yield* handset
		const attempts = MutableRef.make(0)
		const trying = yield* Queue.unbounded<number>()
		yield* Effect.forkChild(
			phone.earned(() =>
				Effect.suspend(() => {
					const step = MutableRef.incrementAndGet(attempts)
					Queue.offerUnsafe(trying, step)
					if (step <= 4) return DROP
					return Effect.void
				})
			)
		)
		yield* Queue.offer(phone.alerts, {value: 'not a token'})
		yield* Queue.offer(phone.alerts, {value: String.toUpperCase(FIRST)})
		assert.strictEqual(yield* Queue.take(trying), 1)
		yield* TestClock.adjust('2 seconds')
		assert.strictEqual(MutableRef.get(attempts), 4)
		assert.strictEqual(yield* Queue.size(phone.acks), 0)
		yield* Queue.offer(phone.recovered, undefined)
		assert.strictEqual(yield* Queue.take(phone.acks), FIRST)
		yield* Queue.offer(phone.recovered, undefined)
		yield* Queue.offer(phone.alerts, {value: FIRST})
		yield* TestClock.adjust('2 seconds')
		assert.strictEqual(MutableRef.get(attempts), 5)
		assert.strictEqual(yield* Queue.size(phone.acks), 0)
	})
)

it.effect(
	'a rotated token supersedes a slow acknowledgement and only the new token is acknowledged',
	Effect.fnUntraced(function* () {
		const phone = yield* handset
		const oldInFlight = yield* Deferred.make<void>()
		const oldAnswer = yield* Deferred.make<void>()
		yield* Effect.forkChild(
			phone.earned((_phone, _generation, _kind, token) => {
				if (token !== FIRST) return Effect.void
				return Effect.andThen(
					Deferred.succeed(oldInFlight, undefined),
					Effect.uninterruptible(Deferred.await(oldAnswer))
				)
			})
		)
		yield* Queue.offer(phone.starts, {value: FIRST})
		yield* Deferred.await(oldInFlight)
		yield* Queue.offer(phone.starts, {value: NEXT})
		yield* TestClock.adjust('10 millis')
		yield* Deferred.succeed(oldAnswer, undefined)
		assert.strictEqual(yield* Queue.take(phone.acks), NEXT)
		assert.strictEqual(yield* Queue.size(phone.acks), 0)
	})
)

it.effect(
	'an Auth refusal stops both lanes, and the same account can register in a new generation',
	Effect.fnUntraced(function* () {
		const phone = yield* handset
		const called = MutableRef.make(Array.empty<readonly [number, string, string]>())
		const refused = yield* Deferred.make<void>()
		yield* Effect.forkChild(
			phone.earned((_phone, generation, kind, token) =>
				Effect.suspend(() => {
					MutableRef.update(called, Array.append([generation, kind, token] as const))
					if (generation === 1) return Effect.andThen(Deferred.succeed(refused, undefined), DENIAL)
					return Effect.void
				})
			)
		)
		yield* Queue.offer(phone.alerts, {value: FIRST})
		yield* Deferred.await(refused)
		yield* TestClock.adjust('1 second')
		yield* Queue.offer(phone.recovered, undefined)
		yield* Queue.offer(phone.starts, {value: NEXT})
		yield* TestClock.adjust('1 second')
		assert.deepStrictEqual(MutableRef.get(called), [[1, 'alert', FIRST]])
		assert.strictEqual(yield* Queue.size(phone.acks), 0)

		yield* SubscriptionRef.set(phone.signedIn, Option.none())
		yield* TestClock.adjust('1 second')
		yield* SubscriptionRef.set(phone.signedIn, Option.some(2))
		assert.strictEqual(yield* Queue.take(phone.acks), NEXT)
		assert.deepStrictEqual(MutableRef.get(called), [
			[1, 'alert', FIRST],
			[2, 'start', NEXT]
		])
		assert.strictEqual(yield* Queue.size(phone.acks), 0)
	})
)
