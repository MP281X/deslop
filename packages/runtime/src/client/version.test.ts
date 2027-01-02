import {assert, it} from '@effect/vitest'

import {Context, Effect, Layer, MutableRef, Option} from 'effect'

import {AtomRegistry} from 'effect/reactivity'
import {TestClock} from 'effect/testing'

import {watchVersion} from './version.ts'
import type {Standing} from './version.ts'

it.effect(
	'a mismatch needs the server to say so, stands while nobody can, and reads again once it is over',
	Effect.fnUntraced(function* () {
		const registry = Context.get(yield* Layer.build(AtomRegistry.layer), AtomRegistry.AtomRegistry)
		const standing = MutableRef.make(Option.none<Standing>())
		const asked = MutableRef.make(0)
		const matched = MutableRef.make(0)
		const version = yield* watchVersion(
			Effect.sync(() => {
				MutableRef.increment(asked)
				return MutableRef.get(standing)
			}),
			registry,
			() => {
				MutableRef.increment(matched)
			}
		)
		const says = Effect.fnUntraced(function* (answer: Option.Option<Standing>) {
			MutableRef.set(standing, answer)
			yield* TestClock.adjust('2 seconds')
			return yield* version.ask
		})
		assert.isFalse(yield* says(Option.none()))
		assert.isFalse(yield* says(Option.some('Same')))
		assert.strictEqual(MutableRef.get(matched), 0)
		// Nothing to check while none is known.
		yield* TestClock.adjust('2 seconds')
		yield* version.recheck
		assert.strictEqual(MutableRef.get(asked), 2)
		assert.isTrue(yield* says(Option.some('Coming')))
		assert.isTrue(yield* says(Option.none()))
		assert.isTrue(Option.exists(registry.get(version.mismatch), mismatch => mismatch.standing === 'Coming'))
		MutableRef.set(standing, Option.some('Same'))
		yield* TestClock.adjust('2 seconds')
		yield* version.recheck
		assert.isTrue(Option.isNone(registry.get(version.mismatch)))
		assert.strictEqual(MutableRef.get(matched), 1)
		// A server that matches within the second the last answer is kept for is heard too.
		assert.isTrue(yield* says(Option.some('Coming')))
		MutableRef.set(standing, Option.some('Same'))
		yield* version.recheck
		assert.isTrue(Option.isNone(registry.get(version.mismatch)))
		const did = MutableRef.make('')
		const press = version.updateBy(
			Effect.sync(() => MutableRef.set(did, 'updated')),
			() => {
				MutableRef.set(did, 'asked again')
			}
		)
		assert.isTrue(yield* says(Option.some('Ready')))
		yield* press
		assert.strictEqual(MutableRef.get(did), 'updated')
		// With the server away there is nothing to update from.
		MutableRef.set(standing, Option.none())
		yield* press
		assert.strictEqual(MutableRef.get(did), 'asked again')
	})
)
