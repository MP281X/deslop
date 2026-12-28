import {assert, describe, it} from '@effect/vitest'

import {Array, Function, MutableRef, Option, pipe} from 'effect'

import {Mark, readFrame, writeFrame} from './frame.ts'
import {Game} from './game.ts'
import {createTestLand} from './land.ts'
import {Many} from './many.ts'
import {forRange} from './math.ts'
import {Sight} from './sight.ts'
import {makeBox} from './solid.ts'
import {ACTORS, ActorInput, FRIENDS} from './wire.ts'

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
	it('does not let a distant lock pull another fight into this one', () => {
		const land = createTestLand()
		const fight = new Many({land, seed: 1})
		fight.join(0, {...land.start.hero, x: 0, z: 0})
		fight.join(FRIENDS, {...land.start.foe, x: 0, z: 34})
		const input = new ActorInput()
		input.lock = FRIENDS
		fight.hear(0, input)
		fight.step()
		assert.strictEqual(fight.target(0), -1)
	})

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
	it('carries the same roll and original time after a rewind and over the wire', () => {
		const fight = charge(6)
		const start = checkpoint(fight)
		const game = new Game(createTestLand())
		game.start(0)
		game.join(0)
		const sight = new Sight()
		sight.look(game, 0)
		sight.take()
		for (const state of [start, start]) {
			fight.load(state)
			const before: number = fight.events.head
			advance(fight, 8)
			const wave = pipe(
				fight.events.list,
				Array.drop(before),
				Array.findFirst(event => event.n === 'wave'),
				Option.getOrThrow
			)
			const packet = writeFrame(game, [wave], Option.some(sight))
			assert.strictEqual(
				wave.seed,
				Math.floor((((7920 * 1_103_515_245 + 12_345) % 2_147_483_648) * 1000) / 2_147_483_648)
			)
			const seen = MutableRef.make(-1)
			const marks = Array.makeBy(ACTORS, () => new Mark())
			assert.deepStrictEqual(readFrame(packet, marks, Function.constUndefined), Option.some(game.m.tick))
			assert.isTrue(marks[0].on)
			assert.deepStrictEqual(
				readFrame(writeFrame(game, [wave], Option.none()), marks, ev => {
					assert.strictEqual(ev.n, 'wave')
					assert.strictEqual(ev.t, wave.t)
					assert.strictEqual(ev.end, Math.fround(wave.end))
					seen.current = ev.seed
				}),
				Option.none()
			)
			assert.isTrue(marks[0].on)
			assert.strictEqual(seen.current, wave.seed)
		}
	})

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

describe('room for a body', () => {
	it('lets the back clear a bank without climbing it', () => {
		const land = createTestLand()
		const fight = new Many({land: {...land, floor: (_x, z, y) => (z < -0.5 && y < 1 ? Infinity : 0)}, seed: 1})
		fight.join(0, land.start.hero)
		const hero = Option.getOrThrow(fight.fighter(0))
		hero.start('fall')
		advance(fight, 30)
		assert.isAbove(hero.place.z, 0.65)
		assert.strictEqual(hero.place.y, 0)
	})

	it('can wade in 85 centimetres, but returns from a fall into deeper water', () => {
		const land = createTestLand()
		const fight = new Many({land: {...land, floor: Function.constant(0), water: x => (x > 2 ? 0.86 : 0.85)}, seed: 1})
		fight.join(0, land.start.hero)
		const hero = Option.getOrThrow(fight.fighter(0))
		assert.strictEqual(hero.ground.height(0, 0, 0), 0)
		hero.place.x = 3
		hero.alt = 10
		hero.vy = -16
		advance(fight, 2)
		assert.isBelow(hero.place.x, 2)
		assert.strictEqual(hero.alt, 0)
	})
})
