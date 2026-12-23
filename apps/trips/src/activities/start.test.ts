import {assert, it} from '@effect/vitest'

import {Array, Effect, Layer, Option, Redacted, Ref, String, pipe} from 'effect'

import {TestClock} from 'effect/testing'

import {NotificationDevices, Registered} from '@deslop/runtime/server/notifications'
import {ApnsToken, apnsAnswer} from '@deslop/runtime/shared/apns'

import {startAnswers} from './start.ts'

import {PushError} from '#push/contract.ts'

const REFUSED = apnsAnswer({channel: Option.none(), reason: Option.some('InvalidProviderToken'), status: 403})

function target(token: string) {
	return {
		bundle: 'xyz.mp281x.trips',
		device: Registered.make({
			receipts: [],
			session: Option.none(),
			starts: Option.some('xyz.mp281x.trips'),
			token: Redacted.make(ApnsToken.make(String.repeat(token, 64)))
		})
	}
}

it.effect(
	'holds a refused start without removing its token, and forgets a dead start token',
	Effect.fnUntraced(function* () {
		const forgotten = yield* Ref.make(Array.empty<Registered>())
		const services = yield* Layer.build(
			Layer.mock(NotificationDevices, {
				forget: removed =>
					pipe(forgotten, Ref.update(Array.append(removed)), Effect.as(Option.some({token: removed.token})))
			})
		)
		const starts = yield* Effect.provideContext(startAnswers, services)
		const refused = target('a')
		assert.instanceOf(yield* Effect.flip(starts.settle(REFUSED, refused)), PushError)
		assert.deepStrictEqual(yield* Ref.get(forgotten), [])
		assert.isTrue(yield* starts.isHeld(target('a')))
		assert.isFalse(yield* starts.isHeld(target('b')))
		yield* TestClock.adjust('30 seconds')
		assert.isTrue(yield* starts.isHeld(refused))
		yield* TestClock.adjust('870 seconds')
		assert.isFalse(yield* starts.isHeld(refused))

		assert.instanceOf(
			yield* Effect.flip(
				starts.settle(apnsAnswer({channel: Option.none(), reason: Option.some('Unregistered'), status: 410}), refused)
			),
			PushError
		)
		assert.deepStrictEqual(yield* Ref.get(forgotten), [refused.device])
	})
)

it.effect(
	'clears the hold when the same start token registers again, but not for another token',
	Effect.fnUntraced(function* () {
		const starts = yield* Effect.provideContext(startAnswers, yield* Layer.build(Layer.mock(NotificationDevices, {})))
		const refused = target('a')
		assert.instanceOf(yield* Effect.flip(starts.settle(REFUSED, refused)), PushError)
		yield* starts.clearStartHold(target('b').device)
		assert.isTrue(yield* starts.isHeld(refused))

		yield* starts.clearStartHold(target('a').device)
		assert.isFalse(yield* starts.isHeld(refused))
	})
)
