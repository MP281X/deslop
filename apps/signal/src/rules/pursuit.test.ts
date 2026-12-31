import {assert, describe, it} from '@effect/vitest'

import {Array, Function, MutableRef, Option, Struct} from 'effect'

import {Mark, readFrame, writeFrame} from './frame.ts'
import {Game} from './game.ts'
import {Many} from './many.ts'
import {forRange} from './math.ts'
import {Sight} from './sight.ts'
import {makeBox} from './solid.ts'
import {ACTORS, ActorInput, FRIENDS, HZ, Word} from './wire.ts'

import {createTestLand} from '#test/land.ts'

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

function charge(z: number, land = createTestLand()) {
	const fight = new Many({land, seed: 1})
	fight.join(0, land.start.hero)
	fight.join(FRIENDS, {...land.start.foe, z})
	fight.manner = 'still'
	const input = new ActorInput()
	input.word = Word.Charge
	fight.hear(0, input)
	advance(fight, 150)
	input.word = Word.Heavy
	fight.hear(0, input)
	return fight
}

describe('a fully charged blade', () => {
	it('stops at a thin wall even when the grip reaches past it', () => {
		const wall = makeBox({hx: 2, hz: 0.05, x: 0, y0: 0, y1: 3, z: 1})
		const fight = charge(2.05, {...createTestLand(), near: () => [wall]})
		advance(fight, HZ)
		const foe = Option.getOrThrow(fight.fighter(FRIENDS))
		assert.strictEqual(foe.hp, foe.full)
	})

	// Against this stance the last centimetre of the sweep lies between 4.18 and 4.19 metres.
	it.each([1.8, 4.18, 4.19, 6])('only hits within the lunging sweep at %s metres, including on replay', z => {
		const fight = charge(z)
		const start = checkpoint(fight)
		const contact = z <= 4.18
		const replay = new Many({land: createTestLand(), seed: 1})
		replay.manner = 'still'
		replay.load(start)
		for (const game of [fight, replay]) {
			advance(game, HZ)
			const hero = Option.getOrThrow(game.fighter(0))
			const foe = Option.getOrThrow(game.fighter(FRIENDS))
			const release = Option.getOrThrow(Array.findFirst(game.events.list, event => event.n === 'heavy'))
			assert.strictEqual(release.tick, 151)
			assert.strictEqual(release.power, 3)
			assert.closeTo(hero.place.z, z === 1.8 ? 0.05 : 1.8, 0.06)
			assert.strictEqual(foe.full - foe.hp, contact ? 33 : 0)
			const hits = Array.filter(game.events.list, event => event.n === 'hit')
			assert.strictEqual(hits.length, contact ? 1 : 0)
			assert.isFalse(Array.some(game.events.list, event => event.n === 'cut' && event.source === 0))
			assert.isTrue(Array.every(hits, Struct.get('full')))
		}
		assert.deepStrictEqual(checkpoint(replay), checkpoint(fight))
	})

	it('does not make a distant opponent dodge a release', () => {
		const fight = charge(6)
		fight.manner = 'fight'
		advance(fight, 30)
		assert.isFalse(Array.some(fight.events.list, event => event.n === 'dash'))
	})
})

describe('timed events', () => {
	it('carries the original time with or without a new view', () => {
		const game = new Game(createTestLand())
		game.start(0)
		game.join(0)
		const sheet = game.m.chronicle.say('sheet', Option.getOrThrow(game.m.fighter(0)), {share: 0.5})
		sheet.ms = 500
		sheet.yaw = 1.5
		const sight = new Sight()
		sight.look(game, 0)
		sight.take()
		const marks = Array.makeBy(ACTORS, () => new Mark())
		for (const view of [Option.some(sight), Option.none<Sight>()]) {
			const packet = writeFrame(game, [sheet], view)
			const seen = MutableRef.make(false)
			const tick = readFrame(packet, marks, event => {
				assert.strictEqual(event.n, 'sheet')
				assert.strictEqual(event.ms, sheet.ms)
				assert.strictEqual(event.yaw, sheet.yaw)
				assert.strictEqual(event.t, sheet.t)
				seen.current = true
			})
			assert.deepStrictEqual(
				tick,
				Option.map(view, () => game.m.tick)
			)
			assert.isTrue(seen.current)
			assert.isTrue(marks[0].on)
		}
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
		advance(fight, HZ)
		assert.isBelow(hero.place.x, 2)
		assert.strictEqual(hero.alt, 0)
	})
})
