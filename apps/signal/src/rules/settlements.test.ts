import {assert, it} from '@effect/vitest'

import {Array, Filter, Function, Number, Option, Struct, pipe} from 'effect'

import {Country} from './country.ts'
import {Game} from './game.ts'
import {forRange} from './math.ts'
import {structureOf} from './structures.ts'
import {distanceToRoad, FIELD} from './watershed.ts'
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
			for (const wall of field.walls) {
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

it('throws from the entrance to either hoop, lands beside the altar and seals the shrine', () => {
	const country = new Country(Function.constant(1))
	const shrine = country.map.districts.of(-1, -7)
	assert.isDefined(shrine)
	assert.strictEqual(shrine.kind, 'shrine')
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
		const worst = {depth: 0, grade: 0, walked: 0}
		const legs = pipe(
			Array.range(-16, 15),
			Array.cartesianWith(Array.range(-16, 15), (i, j) => ({i, j})),
			Array.flatMap(cell =>
				Array.filter(
					country.map.roads.of(cell.i, cell.j),
					leg => Math.floor(leg.x / FIELD) === cell.i && Math.floor(leg.z / FIELD) === cell.j
				)
			)
		)
		for (const leg of legs) {
			const stride = Math.sqrt(leg.length2) / 20
			forRange(0, 20, k => {
				const x = leg.x + (leg.dx * k) / 20
				const z = leg.z + (leg.dz * k) / 20
				const y = country.map.read(x, z, 'bed')
				const next = country.map.read(x + leg.dx / 20, z + leg.dz / 20, 'bed')
				worst.depth = Number.max(worst.depth, country.map.read(x, z, 'water') - y)
				worst.grade = Number.max(worst.grade, Math.abs(y - next) / stride)
				worst.walked += stride
			})
		}
		assert.isAbove(worst.walked, 10_000)
		assert.isAtMost(worst.grade, 0.67)
		assert.isAtMost(worst.depth, 0.1)
	}
})
