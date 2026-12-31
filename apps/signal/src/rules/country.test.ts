import {assert, it} from '@effect/vitest'

import {Array, Function, Number, Option, Predicate, Struct} from 'effect'

import {Country} from './country.ts'
import {Game} from './game.ts'
import {STEP_HEIGHT, gripOn} from './land.ts'
import {forRange} from './math.ts'
import {Passage} from './passage.ts'
import {Shelf} from './watershed.ts'
import {ActorInput, RINGS, RUN, Word} from './wire.ts'

import {createTestLand} from '#test/land.ts'

it('finds distinct supported, clear starts across watersheds', () => {
	for (const seed of [1655, 42_046, 777]) {
		const land = new Country(Function.constant(1), seed).land(createTestLand())
		const game = new Game(land)
		forRange(0, 10, slot => {
			assert.isTrue(game.arrive(slot, slot + 12))
			const who = game.v[slot]
			assert.isDefined(who)

			assert.isAbove(who.y, land.water(who.x, who.z))
			assert.closeTo(who.y, land.floor(who.x, who.z, Infinity), 0.001)
			assert.isEmpty(land.near(who.x, who.z, 1.8))
			assert.isFalse(Array.some(game.v, (other, n) => n < slot && other.x === who.x && other.z === who.z))
		})
	}
})

it('surveys a square of the country anew only when so many others were asked for since', () => {
	const shelf = new Shelf((i, j) => ({i, j}), 3)
	const known = [shelf.of(0, 0), shelf.of(1024, 0), shelf.of(-1, 37)]
	assert.deepEqual(known[1], {i: 1024, j: 0})
	assert.strictEqual(shelf.of(0, 0), known[0])
	assert.strictEqual(shelf.of(1024, 0), known[1])
	shelf.of(5, 5)
	assert.isFalse(shelf.has(0, 0))
	assert.strictEqual(shelf.of(-1, 37), known[2])
	assert.deepEqual(shelf.of(0, 0), {i: 0, j: 0})
})

it('regenerates the same terrain, encounter homes and solid bounds in another copy', () => {
	const a = new Country(Function.constant(1))
	const b = new Country(Function.constant(1))
	const i = 47_093
	const j = -28_712
	const sample = a.map.node(i, j)
	a.map.node(i + 65_536, j)
	assert.notStrictEqual(a.map.node(i, j), sample)
	assert.deepEqual(a.map.node(i, j), b.map.node(i, j))
	function shape(c: Country) {
		return Array.map(c.field(i, j).features, f => [f.solid.name, f.solid.centre, f.solid.y1])
	}
	assert.deepEqual(shape(a), shape(b))
	const count = {n: 0}
	forRange(i, i + 24, k => {
		a.watch(k * 40, j * 40, fight => {
			count.n = Number.increment(count.n)
			assert.deepEqual(b.fight(fight.key), fight)
		})
	})
	assert.isAbove(count.n, 0)
})

it('runs over the meadow seam in both directions', () => {
	const land = new Country(Function.constant(1)).land({
		...createTestLand(),
		floor: Function.constant(1),
		ground: Function.constant(1),
		near: () => []
	})
	const game = new Game(land)
	const go = new ActorInput()
	assert.isTrue(game.join(0, Option.some({x: -2, y: land.ground(-2, 24), yaw: Math.PI, z: 24})))
	const me = game.v[0]
	assert.isDefined(me)
	go.z = -RUN
	forRange(0, 105, () => game.step([go]))
	assert.isBelow(me.z, 19)
	go.z = RUN
	forRange(0, 160, () => game.step([go]))
	assert.isAbove(me.z, 21)
})

it('builds continuous dry treads across the channel in either direction', () => {
	for (const seed of [1655, 42_046, 777]) {
		const country = new Country(Function.constant(1), seed)
		const land = country.land(createTestLand())
		const crossings = {count: 0}
		for (const i of Array.range(-12, 12)) {
			forRange(-12, 13, j => {
				const treads = Array.filter(country.field(i, j).features, f => f.solid.name === 'causeway')
				if (Array.isArrayEmpty(treads)) return
				crossings.count += 1
				Array.forEach(treads, (tread, k) => {
					assert.isAbove(tread.solid.y1, land.water(tread.solid.centre.x, tread.solid.centre.z))
					for (const corner of tread.solid.outline) {
						assert.isAbove(tread.solid.y1, land.ground(corner.x, corner.z))
						assert.isAbove(tread.solid.y1, land.water(corner.x, corner.z))
					}
					const previous = treads[Number.decrement(k)]?.solid.y1 ?? tread.solid.y1
					assert.isAtMost(Math.abs(tread.solid.y1 - previous), STEP_HEIGHT)
					assert.strictEqual(land.floor(tread.solid.centre.x, tread.solid.centre.z, previous), tread.solid.y1)
				})
			})
		}
		assert.isAbove(crossings.count, 0)
	}
})

it('reserves both flights and dry landings, including the lip above a plunge', () => {
	const counts = {flights: 0, rims: 0}
	for (const seed of [1655, 42_046, 777]) {
		const country = new Country(Function.constant(1), seed)
		const land = country.land(createTestLand())
		const passage = new Passage(land)
		for (const i of Array.range(-12, 12)) {
			forRange(-12, 13, j => {
				const field = country.field(i, j)
				assert.isFalse(Array.some(field.features, f => f.solid.name === 'timber'))
				if (!Array.some(field.features, one => Option.isSome(one.ring))) return
				assert.lengthOf(field.holds, 2)
				Array.forEach(field.holds, (target, k) => {
					const start = field.holds[1 - k]
					assert.isDefined(start)
					passage.gather(start.to, target.to)
					assert.isTrue(passage.sees(start.to, target.at))
					assert.isTrue(passage.leads(start.to, target.to))
					assert.strictEqual(Option.getOrThrow(passage.stands(target.to)), target.to.y)
					const site = country.map.gorgeAt(start.to.x, start.to.z)
					if (
						Predicate.isNotUndefined(site) &&
						Math.abs(start.to.x - site.x) < 11 &&
						Math.abs(start.to.z - site.z) < 11
					) {
						counts.rims += 1
					}
					counts.flights += 1
				})
			})
		}
	}
	assert.isAbove(counts.flights, 100)
	assert.isAbove(counts.rims, 0)
})

it('lands on the same bank after decoding a throw and regenerating the field', () => {
	const country = new Country(Function.constant(1))
	const game = new Game(country.land(createTestLand()))
	const [left, right] = country.field(14, -30).holds
	assert.isDefined(left)
	assert.isDefined(right)
	assert.isTrue(game.join(0, Option.some({x: left.to.x, y: left.to.y, yaw: 0, z: left.to.z})))
	const found = Option.getOrThrow(
		Array.findFirst(country.ringsNear(left.to.x, left.to.z), entry => entry.ring === right)
	)
	const throwAt = new ActorInput()
	throwAt.word = Word.Hook
	throwAt.who = RINGS + found.nth
	const decoded = new ActorInput()
	decoded.ask(throwAt.gesture)
	country.field(1038, -30)
	game.step([decoded])
	const me = Option.getOrThrow(game.m.fighter(0))
	assert.isTrue(me.hook.fixed)
	decoded.clear()
	forRange(0, 240, () => {
		if (me.hook.fixed) game.step([decoded])
	})
	assert.isFalse(me.hook.fixed)
	assert.isBelow(me.place.distance(right.to), 0.04)
})

it('pins each lip between wet pools and keeps the neighbouring banks out of the fall', () => {
	const country = new Country(Function.constant(1))
	const count = {drops: 0}
	for (const i of Array.range(-16, 15)) {
		forRange(-16, 16, j => {
			const site = country.map.gorgeAt(i * 120, j * 120)
			if (Predicate.isUndefined(site)) return
			count.drops += 1
			const flow = {water: -Infinity}
			for (const r of Array.range(-23, 23)) {
				const water = country.map.read(site.x + site.dx * r, site.z + site.dz * r, 'water')
				assert.isAtLeast(water, flow.water - 0.01)
				flow.water = water
			}
			const levels = Array.map([-2, 2], r => {
				const x = site.x + site.dx * r
				const z = site.z + site.dz * r
				const water = country.map.read(x, z, 'water')
				assert.isAbove(water, country.map.read(x, z, 'bed'))
				assert.strictEqual(country.map.read(x - site.dz * 7, z + site.dx * 7, 'fall'), 0)
				return water
			})
			assert.closeTo((levels[1] ?? 0) - (levels[0] ?? 0), site.drop, 1e-6)
		})
	}
	assert.isAbove(count.drops, 10)
})

it.each([
	{kind: 'cliff', nth: 147, start: 11},
	{kind: 'cantilever', nth: 90, start: 0},
	{kind: 'birch', nth: 67, start: 1},
	{kind: 'tower', nth: 52, start: 9}
])('crosses fields on a distant $kind hold without placing iron', example => {
	const country = new Country(Function.constant(1))
	const game = new Game(country.land(createTestLand()))
	const at = Option.getOrThrow(country.start(example.start, Function.constTrue))
	game.join(0, Option.some(at))
	const hero = Option.getOrThrow(game.m.fighter(0))
	const local = country.ringsNear(at.x, at.z)
	assert.lengthOf(Array.dedupe(Array.map(local, Struct.get('nth'))), local.length)
	const hold = Option.getOrThrow(Array.findFirst(local, item => item.nth === example.nth)).ring
	assert.isAbove(hero.place.distance(hold.at), 75)
	if (example.kind === 'cliff') {
		assert.closeTo(hold.at.y - country.map.read(hold.at.x, hold.at.z, 'bed'), 0.03, 1e-6)
	} else {
		const walls = hero.land.near(hold.at.x, hold.at.z, 1)
		assert.isTrue(
			Array.some(walls, wall => wall.name === example.kind && gripOn(wall, hold.out).distance(hold.at) < 1e-6)
		)
	}
	const input = new ActorInput()
	input.word = Word.Hook
	input.who = RINGS + example.nth
	input.ask(input.gesture)
	game.step([input])
	assert.isTrue(hero.hook.fixed)
	input.clear()
	forRange(0, 480, () => {
		if (hero.hook.fixed) game.step([input])
	})
	assert.isFalse(hero.hook.fixed)
	assert.isBelow(Math.hypot(hero.place.x - hold.to.x, hero.place.z - hold.to.z), 0.05)
	if (example.kind === 'birch') assert.strictEqual(hero.act.name, 'leap')
	else assert.closeTo(hero.place.y, hold.to.y, 0.05)
})
