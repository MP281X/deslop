import {assert, describe, it} from '@effect/vitest'

import {Array, Option} from 'effect'

import {createTestLand} from './land.ts'
import {Many} from './many.ts'
import {forRange} from './math.ts'
import {makeBox} from './solid.ts'
import {FRIENDS} from './wire.ts'

function chase(height: number) {
	const land = createTestLand()
	const box = makeBox({hx: 2, hz: 2, x: 0, y0: -0.01, y1: height, z: 0})
	const fight = new Many({
		land: {...land, floor: (x, z, y) => (box.covers(x, z) && y + 0.35 >= height ? height : 0), near: () => [box]},
		seed: 1
	})
	fight.join(0, {...land.start.hero, y: height})
	fight.join(FRIENDS, {...land.start.foe, z: 5})
	return fight
}

function advance(fight: Many, steps: number) {
	forRange(0, steps, () => {
		fight.step()
	})
}

function checkpoint(fight: Many) {
	const page = new Float64Array(fight.size)
	fight.save(page)
	return page
}

describe('a hero out of reach', () => {
	it('climbs a ledge even when the fight resumes during a search', () => {
		const fight = chase(2.4)
		advance(fight, 36)
		const copy = chase(2.4)
		copy.load(checkpoint(fight))
		for (const game of [fight, copy]) {
			advance(game, 330)
			assert.closeTo(Option.getOrThrow(game.fighter(FRIENDS)).place.y, 2.4, 0.01)
		}
		assert.deepStrictEqual(checkpoint(copy), checkpoint(fight))
	})

	it('waits in sight below a roof too tall to climb', () => {
		const fight = chase(3)
		advance(fight, 1200)
		const enemy = Option.getOrThrow(fight.fighter(FRIENDS))
		assert.strictEqual(enemy.place.y, 0)
		assert.isAbove(enemy.range, 6)
		assert.isTrue(Array.some(fight.events.list, event => event.n === 'beckon'))
	})
})

function charge(z: number) {
	const land = createTestLand()
	const fight = new Many({land, seed: 1})
	fight.join(0, land.start.hero)
	fight.join(FRIENDS, {...land.start.foe, z})
	const hero = Option.getOrThrow(fight.fighter(0))
	hero.strike('heavy')
	hero.act.let = true
	hero.act.level = 1
	hero.act.t = 0.45
	Option.getOrThrow(fight.fighter(FRIENDS)).start('hurt')
	return fight
}

describe('the travelling edge of a full charge', () => {
	it('fades with distance and survives a rewind', () => {
		const fight = charge(6)
		advance(fight, 8)
		const copy = charge(6)
		copy.load(checkpoint(fight))
		for (const game of [fight, copy]) {
			advance(game, 34)
			const foe = Option.getOrThrow(game.fighter(FRIENDS))
			assert.closeTo(foe.full - foe.hp, 9.9, 1e-6)
		}
		assert.deepStrictEqual(checkpoint(copy), checkpoint(fight))
	})

	it('never counts somebody twice or beyond the end', () => {
		const close = charge(1.8)
		const far = charge(13)
		for (const fight of [close, far]) {
			advance(fight, 42)
			assert.isFalse(Array.some(fight.events.list, event => event.n === 'wavehit'))
		}
		assert.isTrue(Array.some(close.events.list, event => event.n === 'hit'))
		assert.isFalse(Array.some(far.events.list, event => event.n === 'hit'))
	})
})
