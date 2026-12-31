import {assert, it} from '@effect/vitest'

import {Array, Filter, Function, Number, Option, Predicate, Struct, pipe} from 'effect'

import {Country} from './country.ts'
import {Game} from './game.ts'
import {forRange, larger, smaller} from './math.ts'
import {SETTLEMENTS} from './settlements.ts'
import type {SettlementName} from './settlements.ts'
import {structureOf} from './structures.ts'
import {FIELD} from './survey.ts'
import {BALCONY, BASE, CROWN} from './trials.ts'
import {distanceToRoad} from './watershed.ts'
import type {Site} from './watershed.ts'
import {ActorInput, FRIENDS, RINGS, Word} from './wire.ts'

import {createTestLand} from '#test/land.ts'

it('seats each course on a dry court, with a matching drawing and an open arch', () => {
	for (const seed of [1655, 42_046, 777]) {
		const country = new Country(Function.constant(1), seed)
		const land = country.land(createTestLand())
		const found = {count: 0, passes: 0}
		country.nearby(0, 0, 850, site => {
			const field = country.field(Math.floor(site.x / FIELD), Math.floor(site.z / FIELD))
			assert.strictEqual(country.site(site.key), site)
			assert.deepEqual(country.fight(site.key)?.at, site.at)
			assert.isEmpty(land.near(site.at.x, site.at.z, 1))
			found.count += 1
			if (Array.isReadonlyArrayNonEmpty(field.roads)) {
				assert.strictEqual(distanceToRoad(field.roads, site.x, site.z), 0)
				found.passes += 1
			}
			// What is built of many parts is drawn part by part.
			if (SETTLEMENTS[site.kind].works !== Function.constVoid) return
			// A bridge may begin right behind the court.
			for (const wall of Array.filter(
				field.walls,
				one => larger(Math.abs(one.centre.x - site.x), Math.abs(one.centre.z - site.z)) < 12
			)) {
				assert.isTrue(
					Array.some(
						[...field.features, ...field.cliffs],
						item => item.solid.name === wall.name && item.solid.covers(wall.centre.x, wall.centre.z)
					)
				)
			}
			const [arcades, others] = pipe(
				field.features,
				Array.map(Struct.get('solid')),
				Array.partition(Filter.fromPredicate(solid => solid.name === 'arcade'))
			)
			for (const s of arcades) {
				assert.isTrue(Option.isSome(structureOf(s).drawn))
				const mid = land.near(s.centre.x, s.centre.z, 0.05)
				assert.isTrue(Array.every(mid, wall => wall.y0 >= s.y0 + 2.9))
				assert.closeTo(land.floor(s.centre.x, s.centre.z, s.y1), s.y1, 0.001)
			}
			for (const s of others) {
				assert.isTrue(Option.isSome(structureOf(s).drawn))
				for (const corner of [...s.outline, s.centre]) {
					const bed = land.ground(corner.x, corner.z)
					assert.isAbove(bed, land.water(corner.x, corner.z) + 0.1)
					assert.closeTo(bed, site.y, 0.01)
					assert.isAtMost(s.y0, bed + 0.001)
					assert.isAbove(s.y1, bed)
				}
			}
		})
		assert.isAbove(found.count, 50)
		assert.isAbove(found.passes, found.count * 0.9)
	}
})

it('wakes a sentry before aggro range and walks a beat while watching the approach', () => {
	const country = new Country(Function.constant(1))
	const game = new Game(country.land(createTestLand()))
	const site = country.map.districts.of(0, 0)
	assert.isDefined(site)
	assert.isTrue(game.join(0, Option.some({...site.at, z: site.z - 13})))
	game.encounter()
	const guard = game.v[FRIENDS]
	assert.isDefined(guard)
	assert.isTrue(guard.on)
	const start = guard.z
	const walk = {distance: 0}
	forRange(0, 360, () => {
		game.step([])
		walk.distance = Number.max(walk.distance, Math.abs(guard.z - start))
	})
	assert.isAbove(walk.distance, 0.6)
})

type Spot = {readonly jump: boolean; readonly u: number; readonly v: number; readonly y: number}

function districts(country: Country) {
	return pipe(
		Array.cartesian(Array.range(-9, 9), Array.range(-9, 9)),
		Array.map(at => country.map.districts.of(at[0], at[1])),
		Array.filter(Predicate.isNotUndefined)
	)
}

function first(country: Country, kind: typeof SettlementName.Type) {
	return pipe(
		districts(country),
		Array.findFirst(site => site.kind === kind),
		Option.getOrThrow
	)
}

// Runs from one spot to the next, leaping off the edge or at the ledge before him.
function traverse(game: Game, site: Site, spots: readonly Spot[]) {
	const input = new ActorInput()
	const hero = Option.getOrThrow(game.m.fighter(0))
	for (const spot of spots) {
		const run = {leapt: !spot.jump, there: false}
		forRange(0, 360, () => {
			const dx = site.x + spot.u - hero.place.x
			const dz = site.z + spot.v - hero.place.z
			const far = Math.hypot(dx, dz)
			run.there ||= far < 0.3 && hero.alt < 0.01
			if (run.there) return
			const x = hero.place.x + (dx / far) * 0.75
			const z = hero.place.z + (dz / far) * 0.75
			const step = game.land.floor(x, z, hero.place.y + 0.95) - hero.place.y
			const leaps = !run.leapt && hero.alt < 0.01 && Math.abs(step) > 0.4
			run.leapt ||= leaps
			input.word = leaps ? Word.Jump : Word.None
			input.x = (dx / far) * smaller(1, far + 0.2)
			input.z = (dz / far) * smaller(1, far + 0.2)
			game.step([input])
		})
		forRange(0, 40, () => game.step([]))
		assert.closeTo(hero.place.y - site.y, spot.y, 0.05, `${site.kind} ${spot.u} ${spot.v}`)
	}
}

it('breaks the seal of the tower at its crown only, over the ledges or by its hoops', () => {
	const country = new Country(Function.constant(1))
	const site = first(country, 'ascent')
	const game = new Game(country.land(createTestLand()))
	assert.isTrue(game.join(0, Option.some({x: site.x - 6, y: site.y, yaw: 0, z: site.z - 5.6})))
	const rise = 0.9
	traverse(game, site, [
		{jump: false, u: 2.9, v: -5.6, y: BASE},
		{jump: false, u: 3.7, v: -3.8, y: BASE},
		{jump: true, u: 3.7, v: -1.5, y: BASE + rise},
		{jump: true, u: 3.7, v: 1.7, y: BASE + 2 * rise},
		{jump: true, u: 1.6, v: 3.7, y: BASE + 3 * rise},
		{jump: true, u: -1.8, v: 3.7, y: BASE + 4 * rise},
		{jump: true, u: -3.7, v: 1.4, y: BALCONY},
		{jump: false, u: -3.7, v: -1.4, y: BALCONY},
		{jump: true, u: -1.7, v: -3.7, y: BASE + 6 * rise},
		{jump: true, u: 1.5, v: -3.7, y: BASE + 7 * rise}
	])
	game.encounter()
	assert.isFalse(game.cleared(site.key))
	traverse(game, site, [{jump: true, u: 1.4, v: -1.8, y: CROWN}])
	game.encounter()
	assert.isTrue(game.cleared(site.key))
	const lands = Array.filter(
		country.ringsNear(site.x, site.z),
		one => Math.hypot(one.ring.to.x - site.x, one.ring.to.z - site.z) < 14
	)
	assert.deepEqual(
		pipe(
			lands,
			Array.map(one => Number.round(one.ring.to.y - site.y, 2)),
			Array.sort(Number.Order)
		),
		[BASE, BALCONY]
	)
})

it('lets a hero into the walled court over the breach and out again', () => {
	const country = new Country(Function.constant(1))
	const site = first(country, 'sanctuary')
	const land = country.land(createTestLand())
	const sill = pipe(
		land.near(site.x, site.z, 10),
		Array.findFirst(solid => Math.abs(solid.y1 - site.y - 1.5) < 0.01),
		Option.getOrThrow
	)
	const u = sill.centre.x - site.x
	const v = sill.centre.z - site.z
	const wide = Math.abs(u) > Math.abs(v)
	function spot(off: number, y: number) {
		return {jump: y > 0.6, u: wide ? u + Math.sign(u) * off : u, v: wide ? v : v + Math.sign(v) * off, y}
	}
	for (const way of [1, -1]) {
		const game = new Game(land)
		const from = spot(4 * way, 0)
		assert.isTrue(game.join(0, Option.some({x: site.x + from.u, y: site.y, yaw: 0, z: site.z + from.v})))
		traverse(game, site, [spot(1.3 * way, 0.75), spot(0, 1.5), spot(-1.3 * way, 0.75), spot(-3 * way, 0)])
	}
})

it('carries a friend back to every kind of shrine once its seal is broken', () => {
	const country = new Country(Function.constant(1))
	for (const kind of Array.filter(Struct.keys(SETTLEMENTS), name => Option.isSome(SETTLEMENTS[name].trial))) {
		const site = first(country, kind)
		const game = new Game(country.land(createTestLand()))
		assert.isTrue(game.join(0, Option.some({x: 0, y: 0, yaw: 0, z: 0})))
		game.syncSeals([site.key])
		assert.isTrue(game.travel(0, site.key))
	}
})

it('throws from the entrance to either hoop, lands beside the altar and seals the shrine', () => {
	const country = new Country(Function.constant(1))
	const shrine = first(country, 'shrine')
	const field = country.field(Math.floor(shrine.x / FIELD), Math.floor(shrine.z / FIELD))
	assert.lengthOf(field.rings, 2)
	for (const ring of field.rings) {
		const game = new Game(country.land(createTestLand()))
		const approach = {x: shrine.x, y: shrine.y, yaw: Math.PI, z: shrine.z + 11}
		assert.isTrue(game.join(0, Option.some(approach)))
		const target = Option.getOrThrow(
			Array.findFirst(country.ringsNear(approach.x, approach.z), one => one.ring === ring)
		)
		const input = new ActorInput()
		input.word = Word.Hook
		input.who = RINGS + target.nth
		game.step([input])
		const hero = Option.getOrThrow(game.m.fighter(0))
		assert.isTrue(hero.hook.fixed)
		// The rope bites the pier itself, not the air beside or above it.
		assert.isTrue(
			Array.some(
				game.land.near(ring.at.x, ring.at.z, 1),
				solid => solid.y1 > ring.at.y && solid.y0 < ring.at.y && solid.beside(ring.at.x, ring.at.z, 0.05)
			)
		)
		forRange(0, 150, () => {
			if (hero.hook.fixed) game.step([])
		})
		assert.isBelow(hero.place.distance(ring.to), 0.05)
		game.encounter()
		assert.isTrue(game.cleared(shrine.key))
		assert.isFalse(game.v[FRIENDS]?.on)
	}
})

it('keeps passes below the sliding grade and fords shallow through the watershed', () => {
	for (const seed of [1655, 42_046, 777]) {
		const country = new Country(Function.constant(1), seed)
		const land = country.land(createTestLand())
		const count = {deep: 0, steep: 0, walked: 0}
		const raised = Array.filter(districts(country), site => SETTLEMENTS[site.kind].works !== Function.constVoid)
		const legs = pipe(
			Array.range(-8, 7),
			Array.cartesianWith(Array.range(-8, 7), (i, j) => ({i, j})),
			Array.flatMap(cell =>
				Array.filter(
					country.map.roads.of(cell.i, cell.j),
					leg => Math.floor(leg.x / FIELD) === cell.i && Math.floor(leg.z / FIELD) === cell.j
				)
			)
		)
		for (const leg of legs) {
			const length = Math.sqrt(leg.length2)
			forRange(0, Math.floor(length) - 2, k => {
				const x = leg.x + (leg.dx * k) / length
				const z = leg.z + (leg.dz * k) / length
				// Where a town lies the way has ended at its gate.
				if (country.map.settled(x, z, 12)) return
				// Nor does it lead through walls or over a tower.
				if (Array.some(raised, site => Math.hypot(site.x - x, site.z - z) < 14)) return
				// Over the bridges, not under them.
				const high = leg.y + (leg.dy * k) / length + 1.5
				const y = land.floor(x, z, high)
				const next = land.floor(x + (3 * leg.dx) / length, z + (3 * leg.dz) / length, high + 1.5)
				if (country.map.read(x, z, 'water') - y > 0.35) count.deep += 1
				if (Math.abs(y - next) > 3 * 0.67) count.steep += 1
				count.walked += 1
			})
		}
		assert.isAbove(count.walked, 2000)
		// A river may step down right beside a crossing.
		assert.isAtMost(count.steep, count.walked * 0.004)
		assert.isAtMost(count.deep, count.walked * 0.002)
	}
})
