import {assert, it} from '@effect/vitest'

import {Effect, Option, Redacted, String} from 'effect'

import {TestClock} from 'effect/testing'

import {Registered} from '@deslop/runtime/server/notifications'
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

const DEAD = apnsAnswer({channel: Option.none(), reason: Option.some('Unregistered'), status: 410})

it.effect(
	'holds a refused start for a while, and a dead token until its phone registers again',
	Effect.fnUntraced(function* () {
		const starts = yield* startAnswers
		const held = target('a')
		assert.instanceOf(yield* Effect.flip(starts.settle(REFUSED, held)), PushError)
		assert.isTrue(yield* starts.isHeld(target('a')))
		assert.isFalse(yield* starts.isHeld(target('b')))
		yield* TestClock.adjust('30 seconds')
		assert.isTrue(yield* starts.isHeld(held))
		yield* TestClock.adjust('870 seconds')
		assert.isFalse(yield* starts.isHeld(held))

		assert.instanceOf(yield* Effect.flip(starts.settle(DEAD, held)), PushError)
		yield* TestClock.adjust('1 day')
		assert.isTrue(yield* starts.isHeld(held))
		yield* starts.clearStartHold(target('b').device)
		assert.isTrue(yield* starts.isHeld(held))
		yield* starts.clearStartHold(target('a').device)
		assert.isFalse(yield* starts.isHeld(held))
	})
)
