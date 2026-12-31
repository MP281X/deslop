import {assert, it} from '@effect/vitest'

import {Array, Function, Number, Option, Predicate, Struct, pipe} from 'effect'

import {Country} from './country.ts'
import {Errand} from './errand.ts'
import type {Field} from './field.ts'
import {Game} from './game.ts'
import {STEP_HEIGHT} from './land.ts'
import {forRange} from './math.ts'
import {Passage, RING_SEARCH} from './passage.ts'
import {Shelf, squares} from './shelf.ts'
import {Way} from './solid.ts'
import {FIELD} from './survey.ts'
import {ActorInput, RINGS, RUN, Word} from './wire.ts'

import {createTestLand} from '#test/land.ts'

it.each([1655, 42_046, 777])('finds distinct supported, clear starts across watersheds: %i', seed => {
	const land = new Country(Function.constant(1), seed).land(createTestLand())
	const game = new Game(land)
	forRange(0, 5, slot => {
		assert.isTrue(game.arrive(slot, slot + 12))
		const who = game.v[slot]
		assert.isDefined(who)

		assert.isAbove(who.y, land.water(who.x, who.z))
		assert.closeTo(who.y, land.floor(who.x, who.z, Infinity), 0.001)
		assert.isEmpty(land.near(who.x, who.z, 1.8))
		assert.isFalse(Array.some(game.v, (other, n) => n < slot && other.x === who.x && other.z === who.z))
	})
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

// Two hoops over a gap. Those of a tower lead up, not from one to the other.
function isGap(field: Field) {
	return (
		Array.some(field.features, one => Option.isSome(one.ring)) &&
		!Option.exists(field.site, one => one.kind === 'ascent')
	)
}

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
				// The hoops of a tower lead up, not from one to the other.
				if (!isGap(field)) return
				assert.lengthOf(field.holds, 2)
				Array.forEach(field.holds, (target, k) => {
					const start = field.holds[1 - k]
					assert.isDefined(start)
					passage.gather(start.to, target.to)
					assert.isTrue(passage.sees(start.to, target.at))
					assert.isTrue(passage.leads(start.to, target.to))
					assert.closeTo(Option.getOrThrow(passage.stands(target.to)), target.to.y, 1e-9)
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
	const gap = Option.getOrThrow(
		Array.findFirst(Array.range(0, 624), k => {
			const a = (k % 25) - 12
			const b = Math.floor(k / 25) - 12
			const field = country.field(a, b)
			const [near, far] = field.holds
			return isGap(field) && Predicate.isNotUndefined(near) && Predicate.isNotUndefined(far)
				? Option.some({i: a, j: b, left: near, right: far})
				: Option.none()
		})
	)
	assert.isTrue(game.join(0, Option.some({x: gap.left.to.x, y: gap.left.to.y, yaw: 0, z: gap.left.to.z})))
	const found = Option.getOrThrow(
		Array.findFirst(country.ringsNear(gap.left.to.x, gap.left.to.z), entry => entry.ring === gap.right)
	)
	const throwAt = new ActorInput()
	throwAt.word = Word.Hook
	throwAt.who = RINGS + found.nth
	const decoded = new ActorInput()
	decoded.ask(throwAt.gesture)
	country.field(gap.i + 1024, gap.j)
	game.step([decoded])
	const me = Option.getOrThrow(game.m.fighter(0))
	assert.isTrue(me.hook.fixed)
	decoded.clear()
	forRange(0, 240, () => {
		if (me.hook.fixed) game.step([decoded])
	})
	assert.isFalse(me.hook.fixed)
	assert.isBelow(me.place.distance(gap.right.to), 0.04)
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

it.each(['cliff', 'cantilever', 'birch', 'roof'])('crosses fields on a distant %s hold without placing iron', kind => {
	const country = new Country(Function.constant(1))
	const land = country.land(createTestLand())
	const input = new ActorInput()
	// From one start after the other, the first such hold that a rope reaches.
	const flight = Option.getOrThrow(
		Array.findFirst(Array.range(0, 24), start => {
			const at = Option.getOrThrow(new Errand(country.start(start, Function.constTrue)).value)
			for (const near of squares(at, RING_SEARCH, FIELD)) country.field(near[0], near[1])
			const local = country.ringsNear(at.x, at.z)
			assert.lengthOf(Array.dedupe(Array.map(local, Struct.get('nth'))), local.length)
			return Array.findFirst(local, item => {
				const fresh = new Game(land)
				fresh.join(0, Option.some(at))
				const who = Option.getOrThrow(fresh.m.fighter(0))
				// What it is fixed to: a wall of that name, or the bare rock.
				const walls = Array.map(land.near(item.ring.at.x, item.ring.at.z, 0.1), Struct.get('name'))
				const isRock =
					Array.isReadonlyArrayEmpty(walls) &&
					Math.abs(item.ring.at.y - land.ground(item.ring.at.x, item.ring.at.z) - 0.03) < 1e-6
				if (who.place.distance(item.ring.at) < 75 || !(kind === 'cliff' ? isRock : Array.contains(walls, kind))) {
					return Option.none()
				}
				input.word = Word.Hook
				input.who = RINGS + item.nth
				input.ask(input.gesture)
				fresh.step([input])
				input.clear()
				return who.hook.fixed ? Option.some({game: fresh, hero: who, hold: item.ring}) : Option.none()
			})
		})
	)
	forRange(0, 480, () => {
		if (flight.hero.hook.fixed) flight.game.step([input])
	})
	assert.isFalse(flight.hero.hook.fixed)
	assert.isBelow(Math.hypot(flight.hero.place.x - flight.hold.to.x, flight.hero.place.z - flight.hold.to.z), 0.05)
	if (kind === 'birch') assert.strictEqual(flight.hero.act.name, 'leap')
	else assert.closeTo(flight.hero.place.y, flight.hold.to.y, 0.05)
})

it('stops a body at a rail however much of the land round it is asked for, even one wholly in the next field', () => {
	const country = new Country(Function.constant(1), 1655)
	const land = country.land(createTestLand())
	const rails = Array.filter(country.field(-154, 215).walls, solid => solid.z0 > 216 * FIELD)
	assert.isNotEmpty(rails)
	for (const asked of Array.cartesian(rails, [1, 9, 16])) {
		const rail = asked[0]
		assert.lengthOf(
			Array.filter(land.near(rail.centre.x, rail.centre.z, asked[1]), solid => solid === rail),
			1
		)
	}
})

it('posts nobody inside the pier of a bridge', () => {
	const country = new Country(Function.constant(1), 8137)
	const land = country.land(createTestLand())
	const way = new Way()
	const posts = pipe(
		Array.cartesian(Array.range(-122, -118), Array.range(220, 224)),
		Array.map(at => country.field(at[0], at[1]).fight),
		Array.getSomes
	)
	assert.isNotEmpty(posts)
	for (const at of Array.map(posts, Struct.get('at'))) {
		assert.isEmpty(
			Array.filter(
				land.near(at.x, at.z, 1),
				solid => solid.y1 > at.y + STEP_HEIGHT && solid.y0 < at.y + 1.7 && solid.away(at.x, at.z, way).d < 0
			)
		)
	}
})

it('surveys nothing for whoever only looks for holds', () => {
	const country = new Country(Function.constant(1), 1655)
	assert.isEmpty(country.ringsNear(-4776, 8897))
	forRange(-122, -116, i => {
		country.field(i, 222)
	})
	assert.isNotEmpty(country.ringsNear(-4776, 8897))
})
