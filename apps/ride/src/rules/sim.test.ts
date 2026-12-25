import {assert, describe, it} from '@effect/vitest'

import {Array, Function, Number, Option} from 'effect'

import {IDLE_INPUT, Sim, THUMB_PARRY} from './sim.ts'

describe('the rules', () => {
	it('scales cleanly from 1 to 8 players with shades, friendly fire, two empty skill slots, and return from above', () => {
		const eight = new Sim({equal: true, friends: 7, seed: 5})
		assert.strictEqual(eight.people.length, 8)
		assert.strictEqual(eight.foes.length, 4)
		assert.deepStrictEqual(eight.me.skills, [Option.none(), Option.none()])
		assert.strictEqual(eight.tough, 4.2)
		assert.strictEqual(THUMB_PARRY, 0.2)
		const solo = new Sim({friends: 0, seed: 5})
		assert.strictEqual(solo.foes.length, 0)

		// Death and return drops weapon and restores fighter from above.
		eight.me.pieces = 1
		eight.me.hit({x: 0, z: 0}, 1, [0, 1, 0])
		assert.strictEqual(eight.me.s, 'down')
		const itemsBefore: number = eight.items.length
		eight.me.t = eight.me.wait0 + 0.1
		eight.step(1 / 60, Array.map(eight.people, Function.constant(IDLE_INPUT)))
		assert.strictEqual(eight.me.s, 'free')
		assert.strictEqual(eight.me.weapon, 'bare')
		assert.isAbove(eight.me.y, 10)
		assert.strictEqual(eight.items.length, Number.increment(itemsBefore))
	})
})
