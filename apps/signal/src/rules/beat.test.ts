import {assert, describe, it} from '@effect/vitest'

import {Array, Function, Number, Option, pipe} from 'effect'

import {walkerAt} from './beat.ts'
import {Country} from './country.ts'
import type {Encounter} from './encounter.ts'
import {exactHypot} from './exact.ts'
import {Game} from './game.ts'
import {forRange, larger} from './math.ts'
import {FRIENDS, HZ, makeInputs} from './wire.ts'

import {createTestLand} from '#test/land.ts'

const PATH = [
	{x: 0, y: 0, z: 0},
	{x: 10, y: 0, z: 0},
	{x: 10, y: 0, z: 20}
]

const CELLS = Array.flatMap(Array.range(-6, 6), i => Array.map(Array.range(-6, 6), j => ({i, j})))

function walker(path: Encounter['beat'], nth: number, seconds: number) {
	return Option.getOrThrow(walkerAt(path, nth, seconds))
}

describe('those who walk a road', () => {
	it('go there and back without a leap, one behind the other', () => {
		forRange(0, 1200, tenth => {
			const before = walker(PATH, 0, tenth / 10)
			const after = walker(PATH, 0, Number.increment(tenth) / 10)
			assert.isAtMost(exactHypot(after.x - before.x, after.z - before.z), 0.15)
			const next = walker(PATH, 1, tenth / 10 + 1.5)
			assert.closeTo(exactHypot(next.x - before.x, next.z - before.z), 0, 1e-9)
		})
		assert.deepStrictEqual(walker(PATH, 0, 24), {x: 10, y: 0, z: 20})
	})

	it('are where the clock has them, however long ago they were raised', () => {
		const country = new Country(Function.constant(1))
		const land = country.land(createTestLand())
		const fight = pipe(
			CELLS,
			Array.map(at => country.field(at.i, at.j).fight),
			Array.getSomes,
			Array.findFirst(one => Array.isReadonlyArrayNonEmpty(one.beat)),
			Option.getOrThrow
		)
		const game = new Game(land)
		const x = fight.at.x + 24
		game.join(0, Option.some({x, y: land.floor(x, fight.at.z, fight.at.y + 20), yaw: 0, z: fight.at.z}))
		const asked = makeInputs()
		forRange(0, 12, () => {
			game.step(asked)
			game.encounter()
		})
		game.leave(0)
		const last = Number.decrement(fight.population.length)
		const worst = {far: 0}
		forRange(0, 20 * HZ, () => {
			game.step(asked)
			const body = Option.getOrThrow(game.m.fighter(FRIENDS + last))
			const at = walker(fight.beat, last, game.m.tick / HZ)
			worst.far = larger(worst.far, exactHypot(body.place.x - at.x, body.place.z - at.z))
		})
		assert.isBelow(worst.far, 2.5)
	})
})
