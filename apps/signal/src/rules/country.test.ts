import {assert, it} from '@effect/vitest'

import {Array, Function, Number, Option, Predicate, Struct, pipe} from 'effect'

import {Country} from './country.ts'
import type {Field} from './field.ts'
import {Game} from './game.ts'
import {STEP_HEIGHT} from './land.ts'
import type {Land} from './land.ts'
import {forRange} from './math.ts'
import {Passage, ROPE} from './passage.ts'
import {Shelf} from './shelf.ts'
import {Way} from './solid.ts'
import {AXES, FIELD, fieldKey} from './survey.ts'
import {Vec} from './vector.ts'
import {ActorInput, RUN} from './wire.ts'

import {createTestLand} from '#test/land.ts'
import {holdBy} from '#test/rope.ts'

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

it.each(AXES)('uses the flank to a trial’s only neighbour (%i, %i), six metres lower', (a, b) => {
	const map = new Country(Function.constant(1)).map
	// Adjacent fields astride a district border, with no other approach.
	const i = a < 0 ? 8 : 11
	const j = b < 0 ? 8 : 11
	const x = (i + 0.5) * FIELD
	const z = (j + 0.5) * FIELD
	function terrace(u: number, v: number, y: number) {
		const at = {x: x + u * FIELD, y, yaw: 0, z: z + v * FIELD}
		return {...at, at, key: fieldKey(i + u, j + v), seed: 0.3}
	}
	map.districts.put(2, 2, {...terrace(0, 0, 24), kind: 'ascent'})
	for (const axis of AXES) {
		const [u, v] = axis
		map.districts.put(2 + u, 2 + v, u === a && v === b ? {...terrace(a, b, 18), kind: 'tower'} : undefined)
	}
	const legs = map.roads.of(i, j)
	assert.isTrue(Array.some(legs, leg => Math.abs(leg.dy) === 6 && leg.length2 === FIELD * FIELD))
	assert.isTrue(
		Array.some(
			legs,
			leg => Math.hypot(leg.x - x, leg.z - z) === 9 || Math.hypot(leg.x + leg.dx - x, leg.z + leg.dz - z) === 9
		)
	)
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

function checkCrossing(field: Field, land: Land) {
	const treads = Array.filter(field.features, f => f.solid.name === 'causeway')
	if (Array.isArrayEmpty(treads)) return false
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
	return true
}

// Two hoops over a gap. Those of a tower lead up, not from one to the other.
function isGap(field: Field) {
	return (
		Array.some(field.features, one => Option.isSome(one.ring)) &&
		!Option.exists(field.site, one => one.kind === 'ascent')
	)
}

it('builds continuous dry crossings and reserves both flights and dry landings, including the lip above a plunge', () => {
	const counts = {flights: 0, rims: 0}
	for (const seed of [1655, 42_046, 777]) {
		const country = new Country(Function.constant(1), seed)
		const land = country.land(createTestLand())
		const passage = new Passage(land)
		const crossings = {count: 0}
		for (const i of Array.range(-12, 12)) {
			forRange(-12, 13, j => {
				const field = country.field(i, j)
				if (checkCrossing(field, land)) crossings.count += 1
				assert.isFalse(Array.some(field.features, f => f.solid.name === 'timber'))
				// The hoops of a tower lead up, not from one to the other.
				if (!isGap(field)) return
				const rings = Array.getSomes(Array.map(field.features, Struct.get('ring')))
				assert.lengthOf(rings, 2)
				Array.forEach(rings, (target, k) => {
					const start = rings[1 - k]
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
		assert.isAbove(crossings.count, 0)
	}
	assert.isAbove(counts.flights, 100)
	assert.isAbove(counts.rims, 0)
})

it('bites the pier on the far bank of a river from the near one', () => {
	const country = new Country(Function.constant(1))
	const land = country.land(createTestLand())
	const pairs = pipe(
		Array.range(0, 624),
		Array.map(k => country.field((k % 25) - 12, Math.floor(k / 25) - 12)),
		Array.filter(isGap),
		Array.map(field => Array.getSomes(Array.map(field.features, Struct.get('ring')))),
		Array.filter(rings => (rings[0]?.to.distance(rings[1]?.at ?? rings[0].to) ?? Infinity) < 15)
	)
	assert.isNotEmpty(pairs)
	for (const rings of pairs) {
		const [near, far] = rings
		assert.isDefined(near)
		assert.isDefined(far)
		const game = new Game(land)
		assert.isTrue(game.join(0, Option.some({x: near.to.x, y: near.to.y, yaw: 0, z: near.to.z})))
		assert.isTrue(Option.isSome(holdBy(game, 0, far.at)))
	}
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

it('has something for the rope within reach of nearly every dry place', () => {
	const land = new Country(Function.constant(1)).land(createTestLand())
	const game = new Game(land)
	assert.isTrue(game.join(0, Option.some({x: 0, y: 0, yaw: 0, z: 0})))
	const me = Option.getOrThrow(game.m.fighter(0))
	const dry = pipe(
		Array.range(0, 99),
		Array.map(k => new Vec(900 + (k % 10) * 31, 0, -1300 + Math.floor(k / 10) * 31)),
		Array.map(at => at.put(at.x, land.floor(at.x, at.z, Infinity), at.z)),
		Array.filter(at => Math.abs(at.y) < 500 && land.water(at.x, at.z) < at.y)
	)
	const caught = Array.countBy(dry, at => {
		me.place.set(at)
		return Option.isSome(holdBy(game, 0, at, ROPE.hold))
	})
	assert.isAbove(caught / dry.length, 0.9)
})

it('stops a body at a rail however much of the land round it is asked for, even one wholly in the next field', () => {
	const country = new Country(Function.constant(1), 1655)
	const land = country.land(createTestLand())
	const rails = Array.filter(country.field(-15, 5).walls, solid => solid.z0 > 6 * FIELD && solid.name === 'parapet')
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

it('fills only enclosed lows, independently of the order in which the triangle fan is visited', () => {
	const forward = new Country(Function.constant(0)).map
	const reverse = new Country(Function.constant(0)).map
	reverse.plans = {...reverse.plans, drains: forward.drainsOf(1)}
	const fan = [
		[0, 0],
		[1, 0],
		[1, 1],
		[0, 1],
		[-1, 0],
		[-1, -1],
		[0, -1]
	] as const
	for (const origin of Array.cartesian(Array.range(-180, -150), Array.range(70, 100))) {
		const [i, j] = origin
		const heights = Array.map(fan, point => forward.node(i + point[0], j + point[1]).bed)
		const other = pipe(
			fan,
			Array.reverse,
			Array.map(point => reverse.node(i + point[0], j + point[1]).bed),
			Array.reverse
		)
		assert.deepStrictEqual(heights, other)
		const centre = forward.node(i, j)
		if (centre.bed > centre.water) {
			assert.isTrue(
				pipe(
					heights,
					Array.drop(1),
					Array.some(y => y <= centre.bed + 0.45)
				)
			)
		}
	}
})
