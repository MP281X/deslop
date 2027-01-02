import {assert, describe, it} from '@effect/vitest'

import {Array, Function, Number, Option} from 'effect'

import {Country} from './country.ts'
import {exactHypot} from './exact.ts'
import {AID, Game} from './game.ts'
import {enemyAt, numberOfEnemy} from './kinds.ts'
import {forRange} from './math.ts'
import type {ArenaName} from './posts.ts'
import {Way} from './solid.ts'
import {Vec} from './vector.ts'
import {ACTORS, ENEMIES, FRIENDS, HZ, Word, makeInputs} from './wire.ts'

import {createTestLand, testEncounter} from '#test/land.ts'
import {holdBy} from '#test/rope.ts'

const KEEPERS = ['sentinel', 'stalker'] as const

function openCountry() {
	const country = new Country(Function.constant(1))
	return {country, land: country.land(createTestLand())}
}

function lairOf(country: Country, boss: ArenaName) {
	const fight = Option.getOrThrow(Option.fromUndefinedOr(country.arena(boss, 0, 0)))
	return {arena: Option.getOrThrow(fight.arena), fight}
}

// One friend at the spring, taken by Dev to that boss.
function met(boss: ArenaName) {
	const world = openCountry()
	const game = new Game(world.land)
	game.join(0, Option.some({x: 0, y: 0, yaw: 0, z: 0}))
	game.spawnAhead(0, boss)
	return {...world, ...lairOf(world.country, boss), game}
}

function body(game: Game, slot: number) {
	return Option.getOrThrow(game.m.fighter(slot))
}

function living(game: Game) {
	return Array.filter(
		Array.range(FRIENDS, Number.decrement(ACTORS)),
		slot => game.v[slot]?.on === true && !game.v[slot].dead
	)
}

// The town under a fall has a watch of its own.
function bosses(game: Game) {
	return Array.filter(living(game), slot => body(game, slot).kind.role === 'boss')
}

function fell(game: Game, slot: number) {
	body(game, slot).hp = 0
	body(game, slot).dead = true
}

function wait(game: Game, steps: number, asked = makeInputs()) {
	forRange(0, steps, () => {
		game.encounter()
		game.step(asked)
	})
}

describe('the ground a boss is met on', () => {
	it.each(KEEPERS)('is a dry, open floor with a clear way in, for the %s', boss => {
		const world = openCountry()
		const lair = lairOf(world.country, boss)
		const way = new Way()
		function isFree(x: number, z: number, y: number, r: number) {
			return Array.every(world.land.near(x, z, r + 0.5), solid => solid.y1 < y - 0.5 || solid.away(x, z, way).d > r)
		}
		for (const ring of [0, 3, 6, 9, 12]) {
			for (const nth of Array.range(0, 23)) {
				const x = lair.fight.at.x + ring * Math.sin((nth * Math.PI) / 12)
				const z = lair.fight.at.z + ring * Math.cos((nth * Math.PI) / 12)
				const y = world.land.ground(x, z)
				assert.isAbove(y, world.land.water(x, z) + 0.3)
				assert.isBelow(Math.abs(y - lair.fight.at.y), 2.4)
				assert.isTrue(isFree(x, z, y, 0.4), `${ring} m out`)
			}
		}
		const steps = Array.range(0, 28)
		for (const step of steps) {
			const x = lair.fight.at.x + ((lair.arena.approach.x - lair.fight.at.x) * step) / 28
			const z = lair.fight.at.z + ((lair.arena.approach.z - lair.fight.at.z) * step) / 28
			assert.isTrue(isFree(x, z, world.land.ground(x, z), 3))
			assert.isAbove(world.land.ground(x, z), world.land.water(x, z) + 0.3)
		}
		const reach = lair.fight.radius + enemyAt(numberOfEnemy(boss)).leash
		assert.isAbove(
			exactHypot(lair.arena.approach.x - lair.fight.at.x, lair.arena.approach.z - lair.fight.at.z),
			reach + 2
		)
		// Something solid and tall stands wherever the plan says so.
		for (const fin of lair.arena.fins) {
			assert.isTrue(
				Array.some(world.land.near(fin.x, fin.z, 0.5), solid => solid.covers(fin.x, fin.z) && solid.y1 > fin.y + 4.5)
			)
		}
	})

	it('gives the Sentinel two pillars the rope bites from the floor, high enough to swing from', () => {
		const dev = met('sentinel')
		assert.lengthOf(dev.arena.fins, 2)
		dev.game.leave(FRIENDS)
		for (const fin of dev.arena.fins) {
			const off = exactHypot(dev.fight.at.x - fin.x, dev.fight.at.z - fin.z) / 12
			const [x, z] = [fin.x + (dev.fight.at.x - fin.x) / off, fin.z + (dev.fight.at.z - fin.z) / off]
			dev.game.m.relocate(0, {x, y: dev.game.land.floor(x, z, Infinity), yaw: 0, z})
			const top = Array.reduce(dev.game.land.near(fin.x, fin.z, 0.5), fin.y, (high, solid) =>
				solid.covers(fin.x, fin.z) ? Number.max(high, solid.y1) : high
			)
			const code = Option.getOrThrow(holdBy(dev.game, 0, new Vec(fin.x, top, fin.z), 2.5))
			assert.isAbove(Option.getOrThrow(body(dev.game, 0).hook.finds(code)).y, dev.fight.at.y + 5)
			const asked = makeInputs()
			const input = Option.getOrThrow(Array.head(asked))
			input.word = Word.Bite
			input.who = code
			dev.game.step(asked)
			input.clear()
			wait(dev.game, HZ / 4)
			assert.isTrue(body(dev.game, 0).hook.swings)
			input.word = Word.Loose
			dev.game.step(asked)
			wait(dev.game, 2 * HZ)
		}
	})

	it.each(KEEPERS)('has the %s waiting for whoever walks up, and hunting nobody who stays outside', boss => {
		const world = openCountry()
		const lair = lairOf(world.country, boss)
		const game = new Game(world.land)
		game.join(0, Option.some(lair.arena.approach))
		wait(game, 24)
		const [foe] = bosses(game)
		assert.isDefined(foe)
		assert.strictEqual(body(game, foe).kind.name, boss)
		assert.isBelow(exactHypot(body(game, foe).place.x - lair.fight.at.x, body(game, foe).place.z - lair.fight.at.z), 1)
		assert.isFalse(game.m.hunting(foe, 0))
	})
})

describe('dev and a boss', () => {
	it.each(KEEPERS)('sets him on the way in, facing the %s, which comes once he walks on', boss => {
		const dev = met(boss)
		const [me, foe] = [body(dev.game, 0), body(dev.game, FRIENDS)]
		assert.strictEqual(foe.kind.name, boss)
		assert.isBelow(exactHypot(me.place.x - dev.arena.approach.x, me.place.z - dev.arena.approach.z), 1)
		const to = Math.atan2(foe.place.x - me.place.x, foe.place.z - me.place.z)
		assert.isAbove(Math.cos(to - me.yaw), 0.99)
		wait(dev.game, HZ)
		assert.isFalse(dev.game.m.hunting(FRIENDS, 0))

		const asked = makeInputs()
		const input = Option.getOrThrow(Array.head(asked))
		const strikes = {any: false}
		forRange(0, 12 * HZ, () => {
			const at = body(dev.game, 0)
			const off = exactHypot(dev.fight.at.x - at.place.x, dev.fight.at.z - at.place.z)
			input.x = off > 3 ? (dev.fight.at.x - at.place.x) / off : 0
			input.z = off > 3 ? (dev.fight.at.z - at.place.z) / off : 0
			dev.game.encounter()
			dev.game.step(asked)
			if (body(dev.game, 0).hp < 100) strikes.any = true
		})
		assert.isTrue(strikes.any)
	})

	it.each(KEEPERS)('keeps the selected half while walking up to the %s', boss => {
		const dev = met(boss)
		dev.game.turn(0, boss, 'second')
		wait(dev.game, HZ * 2)
		assert.isTrue(body(dev.game, FRIENDS).secondHalf)
		dev.game.turn(0, boss, 'first')
		assert.isFalse(body(dev.game, FRIENDS).secondHalf)
	})

	it('leaves cover before the whole crossing warning, then completes the pass on the shelf', () => {
		const dev = met('stalker')
		dev.game.turn(0, 'stalker', 'second')
		dev.game.m.relocate(0, {...dev.fight.at, z: dev.fight.at.z + 3})
		dev.game.read()
		const beast = body(dev.game, FRIENDS)
		const run = {hidden: 0, warned: 0}
		forRange(0, HZ * 10, () => {
			if (run.warned > 0 && beast.act.name !== 'crossing') return
			dev.game.step([])
			if (beast.act.name === 'crossing') {
				assert.isTrue(beast.clear())
				assert.strictEqual(beast.finStep, 0)
				run.warned += 1
			} else if (!beast.clear()) {
				assert.isAbove(beast.finStep, 0)
				run.hidden += 1
			}
		})
		assert.isAbove(run.hidden, HZ / 4)
		assert.isAbove(run.warned, 1.5 * HZ)
	})

	it('brings a second one to the same fight, and leaves every other fight alone', () => {
		const dev = met('stalker')
		dev.game.spawnAhead(0, 'sentinel')
		const [stalker, sentinel] = bosses(dev.game)
		assert.isDefined(stalker)
		assert.isDefined(sentinel)
		body(dev.game, sentinel).hp -= 40
		const wounded = body(dev.game, sentinel).hp
		dev.game.join(1, Option.some({x: 5, y: 0, yaw: 0, z: 5}))
		dev.game.spawnAhead(1, 'sentinel')
		assert.deepStrictEqual(bosses(dev.game), [stalker, sentinel])
		assert.strictEqual(body(dev.game, sentinel).hp, wounded)
		assert.isAbove(body(dev.game, 0).place.distance(body(dev.game, 1).place), 1)

		const other = body(dev.game, stalker)
		dev.game.turn(0, 'sentinel', 'second')
		assert.isBelow(body(dev.game, sentinel).hp, body(dev.game, sentinel).full / 2)
		dev.game.turn(0, 'sentinel', 'first')
		assert.strictEqual(body(dev.game, sentinel).hp, body(dev.game, sentinel).full)
		assert.strictEqual(body(dev.game, stalker), other)
		assert.strictEqual(other.hp, other.full)
	})

	it('begins the fight anew where the last one fell', () => {
		const dev = met('sentinel')
		fell(dev.game, FRIENDS)
		wait(dev.game, 2)
		dev.game.spawnAhead(0, 'sentinel')
		assert.strictEqual(bosses(dev.game).length, 1)
		assert.strictEqual(body(dev.game, FRIENDS).hp, body(dev.game, FRIENDS).full)
	})

	it('never gives the place of a wounded boss to anybody else', () => {
		const dev = met('sentinel')
		body(dev.game, FRIENDS).hp -= 10
		dev.game.m.relocate(0, {x: 0, y: 0, yaw: 0, z: 0})
		dev.game.read()
		forRange(Number.increment(FRIENDS), ACTORS, slot => {
			dev.game.join(slot, Option.some({x: 300 + slot * 5, y: 0, yaw: 0, z: 900}), {ground: 0, kind: 0, nth: 0})
		})
		assert.strictEqual(living(dev.game).length, ENEMIES)
		dev.game.spawnAhead(0, 'stalker')
		assert.strictEqual(dev.game.m.grounds[FRIENDS], lairOf(dev.country, 'sentinel').fight.key)
		assert.isTrue(Array.some(bosses(dev.game), slot => body(dev.game, slot).kind.name === 'stalker'))
	})
})

describe('a fight that is lost', () => {
	it.each(KEEPERS)('restarts only an explicit %s rehearsal in its second half', boss => {
		const dev = met(boss)
		dev.game.turn(0, boss, 'second')
		dev.game.m.relocate(0, {...dev.fight.at, z: dev.fight.at.z + 4})
		dev.game.read()
		fell(dev.game, 0)
		wait(dev.game, AID.wipe)
		assert.isTrue(body(dev.game, FRIENDS).secondHalf)
		dev.game.turn(0, boss, 'first')
		assert.isFalse(body(dev.game, FRIENDS).secondHalf)
	})

	it.each(KEEPERS)('is met again within a second, from the way in, with the %s whole and at home', boss => {
		const dev = met(boss)
		dev.game.m.relocate(0, {...dev.fight.at, z: dev.fight.at.z + 4})
		dev.game.read()
		// It has strayed far from where he lies.
		const strayed = body(dev.game, FRIENDS)
		strayed.hp = 20
		strayed.place.put(dev.arena.fins[0]?.x ?? 0, dev.fight.at.y, dev.fight.at.z)
		dev.game.read()
		fell(dev.game, 0)
		wait(dev.game, Number.decrement(AID.wipe))
		assert.isTrue(dev.game.v[0]?.dead)
		wait(dev.game, 1)
		assert.isTrue(Number.between(AID.wipe / HZ, {maximum: 0.9, minimum: 0.75}))
		assert.strictEqual(dev.game.v[0].hp, 100)
		assert.isBelow(exactHypot(dev.game.v[0].x - dev.arena.approach.x, dev.game.v[0].z - dev.arena.approach.z), 8)
		const foe = body(dev.game, FRIENDS)
		assert.strictEqual(foe.hp, foe.full)
		assert.isBelow(exactHypot(foe.place.x - dev.fight.at.x, foe.place.z - dev.fight.at.z), 8)
		assert.isFalse(dev.game.m.hunting(FRIENDS, 0))
	})

	it('waits for a friend who stands in it, not for one in another fight', () => {
		const encounters = Array.map([0, 200], (x, key) => testEncounter({x, y: 0, yaw: 0, z: 0}, {key}))
		const game = new Game({...createTestLand(), encounters, floor: Function.constant(0)})
		forRange(0, 3, slot => {
			game.join(slot, Option.some({x: [4, 30, 204][slot] ?? 0, y: 0, yaw: 0, z: 0}))
		})
		game.encounter()
		const [near, far] = living(game)
		assert.isDefined(near)
		assert.isDefined(far)
		body(game, far).hp = 15
		fell(game, 0)
		wait(game, AID.wipe + 20)
		assert.isTrue(game.v[0]?.dead)
		assert.isAbove(game.untilRise(0), 3)

		fell(game, 1)
		wait(game, AID.wipe)
		assert.isFalse(game.v[0].dead)
		assert.isFalse(game.v[1]?.dead)
		assert.strictEqual(body(game, near).hp, body(game, near).full)
		assert.isBelow(body(game, far).hp, 16)
	})

	it('counts everybody from one to the next as one party', () => {
		const game = new Game({...createTestLand(), floor: Function.constant(0)})
		forRange(0, 3, slot => {
			game.join(slot, Option.some({x: slot * 45, y: 0, yaw: 0, z: 0}))
		})
		fell(game, 0)
		fell(game, 1)
		wait(game, AID.wipe * 2)
		assert.isTrue(game.v[0]?.dead)
		assert.isTrue(game.v[1]?.dead)
	})
})

describe('a boss that is beaten', () => {
	it('marks the map for good and still comes back in his own time', () => {
		const at = {x: 0, y: 0, yaw: 0, z: 0}
		const encounters = Array.map([0, 300], (x, key) =>
			testEncounter({...at, x}, {key, population: ['doorman'], wakes: 15})
		)
		const game = new Game({...createTestLand(), encounters, floor: Function.constant(0)})
		game.join(0, Option.some({...at, x: 12}))
		game.encounter()
		assert.deepStrictEqual(game.seals(), [])
		fell(game, FRIENDS)
		wait(game, 2)
		assert.deepStrictEqual(game.seals(), [0])
		game.leave(FRIENDS)

		// The other one falls a minute later and is away a minute longer.
		wait(game, 60 * HZ)
		game.m.relocate(0, {...at, x: 312})
		game.read()
		game.encounter()
		const [other] = bosses(game)
		assert.isDefined(other)
		fell(game, other)
		wait(game, 2)
		game.leave(other)
		assert.deepStrictEqual(game.seals(), [0, 1])
		game.m.relocate(0, {...at, x: 12})
		game.read()
		wait(game, 115 * HZ)
		assert.deepStrictEqual(bosses(game), [])
		wait(game, 6 * HZ)
		assert.deepStrictEqual(
			Array.map(bosses(game), slot => game.m.grounds[slot]),
			[0]
		)
		game.m.relocate(0, {...at, x: 312})
		game.read()
		wait(game, 30 * HZ)
		assert.isFalse(Array.some(bosses(game), slot => game.m.grounds[slot] === 1))
		assert.deepStrictEqual(game.seals(), [0, 1])
	})

	it.each(KEEPERS)('is recorded for the %s Dev brought, and nobody else takes its ground', boss => {
		const dev = met(boss)
		fell(dev.game, FRIENDS)
		wait(dev.game, 2)
		assert.deepStrictEqual(dev.game.seals(), [dev.fight.key])
		wait(dev.game, 6 * HZ)
		assert.deepStrictEqual(bosses(dev.game), [])
		assert.isFalse(dev.game.travel(0, dev.fight.key))
	})
})
