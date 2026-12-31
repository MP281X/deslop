import {assert, it} from '@effect/vitest'

import {Array, Function, Number, Option} from 'effect'

import {Country} from './country.ts'
import {Game} from './game.ts'
import {forRange, larger} from './math.ts'
import {structureOf} from './structures.ts'
import {FIELD} from './survey.ts'
import {distanceToRoad} from './watershed.ts'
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
			for (const item of field.features) {
				const s = item.solid
				assert.isTrue(Option.isSome(structureOf(s).drawn))
				if (s.name === 'arcade') {
					const mid = land.near(s.centre.x, s.centre.z, 0.05)
					assert.isTrue(Array.every(mid, wall => wall.y0 >= s.y0 + 2.9))
					assert.closeTo(land.floor(s.centre.x, s.centre.z, s.y1), s.y1, 0.001)
				} else {
					for (const corner of [...s.outline, s.centre]) {
						const bed = land.ground(corner.x, corner.z)
						assert.isAbove(bed, land.water(corner.x, corner.z) + 0.1)
						assert.closeTo(bed, site.y, 0.01)
						assert.isAtMost(s.y0, bed + 0.001)
						assert.isAbove(s.y1, bed)
					}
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
	const site = country.map.district(0, 0)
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
	const shrine = country.map.district(-1, -7)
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
		const land = country.land(createTestLand())
		const count = {deep: 0, steep: 0, walked: 0}
		for (const i of Array.range(-12, 11)) {
			for (const j of Array.range(-12, 11)) {
				for (const leg of Array.filter(
					country.map.roads.field(i, j),
					section => Math.floor(section.x / FIELD) === i && Math.floor(section.z / FIELD) === j
				)) {
					const length = Math.sqrt(leg.length2)
					forRange(0, Math.floor(length) - 2, k => {
						const x = leg.x + (leg.dx * k) / length
						const z = leg.z + (leg.dz * k) / length
						// Where a town lies the way has ended at its gate.
						if (country.map.settled(x, z, 12)) return
						// Over the bridges, not under them.
						const high = leg.y + (leg.dy * k) / length + 1.5
						const y = land.floor(x, z, high)
						const next = land.floor(x + (3 * leg.dx) / length, z + (3 * leg.dz) / length, high + 1.5)
						if (country.map.read(x, z, 'water') - y > 0.35) count.deep += 1
						if (Math.abs(y - next) > 3 * 0.67) count.steep += 1
						count.walked += 1
					})
				}
			}
		}
		assert.isAbove(count.walked, 5000)
		// A river may step down right beside a crossing.
		assert.isAtMost(count.steep, count.walked * 0.004)
		assert.isAtMost(count.deep, count.walked * 0.001)
	}
})
