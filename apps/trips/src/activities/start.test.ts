import {assert, it} from '@effect/vitest'

import {Array, Effect, Layer, Option, Redacted, Ref, String} from 'effect'

import {TestClock} from 'effect/testing'

import {ApnsToken, apnsAnswer} from '@deslop/runtime/shared/apns'

import {startAnswers} from './start.ts'

import {Device, PhoneId, PushError} from '#push/contract.ts'
import {Push} from '#push/server.ts'

const REFUSED = apnsAnswer({channel: Option.none(), reason: Option.some('InvalidProviderToken'), status: 403})

function device(token: string, kind: Device['kind'] = 'start') {
	return Device.make({
		bundle: 'xyz.mp281x.trips',
		kind,
		phone: PhoneId.make('phone-a'),
		token: Redacted.make(ApnsToken.make(String.repeat(64)(token)))
	})
}

it.effect(
	'holds a refused start without removing its token, and forgets a dead start token',
	Effect.fnUntraced(function* () {
		const forgotten = yield* Ref.make(Array.empty<Device>())
		const services = yield* Layer.build(
			Layer.mock(Push, {forget: removed => Ref.update(forgotten, Array.append(removed))})
		)
		const starts = yield* Effect.provideContext(startAnswers, services)
		const target = device('a')
		assert.instanceOf(yield* Effect.flip(starts.settle(REFUSED, target)), PushError)
		assert.deepStrictEqual(yield* Ref.get(forgotten), [])
		assert.isTrue(yield* starts.isHeld(device('a')))
		assert.isFalse(yield* starts.isHeld(device('b')))
		yield* TestClock.adjust('30 seconds')
		assert.isTrue(yield* starts.isHeld(target))
		yield* TestClock.adjust('870 seconds')
		assert.isFalse(yield* starts.isHeld(target))

		assert.instanceOf(
			yield* Effect.flip(
				starts.settle(apnsAnswer({channel: Option.none(), reason: Option.some('Unregistered'), status: 410}), target)
			),
			PushError
		)
		assert.deepStrictEqual(yield* Ref.get(forgotten), [target])
	})
)

it.effect(
	'clears the hold when the same start token registers again, but not for another token or kind',
	Effect.fnUntraced(function* () {
		const starts = yield* Effect.provideContext(startAnswers, yield* Layer.build(Layer.mock(Push, {})))
		const target = device('a')
		assert.instanceOf(yield* Effect.flip(starts.settle(REFUSED, target)), PushError)
		yield* starts.clearStartHold(device('b'))
		yield* starts.clearStartHold(device('a', 'alert'))
		assert.isTrue(yield* starts.isHeld(target))

		yield* starts.clearStartHold(device('a'))
		assert.isFalse(yield* starts.isHeld(target))
	})
)
