import {assert, it} from '@effect/vitest'

import {Array, Function, Number, Option} from 'effect'

import {Country} from './country.ts'
import {Game} from './game.ts'
import {createTestLand} from './land.ts'
import {forRange} from './math.ts'
import {KIT} from './sites.ts'
import {distanceToRoad, FIELD} from './watershed.ts'
import {FRIENDS} from './wire.ts'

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
						field.features,
						item => item.solid.name === wall.name && item.solid.covers(wall.centre.x, wall.centre.z)
					)
				)
			}
			for (const item of field.features) {
				const s = item.solid
				assert.isTrue(s.name === 'anchor' || Array.some(KIT.literals, name => name === s.name))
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
