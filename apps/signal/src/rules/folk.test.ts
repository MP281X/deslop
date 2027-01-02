import {assert, it} from '@effect/vitest'

import {Array, Function, Number, Option, pipe} from 'effect'

import {Country} from './country.ts'
import {exactHypot} from './exact.ts'
import {Folk} from './folk.ts'
import type {View} from './folk.ts'
import {homesOf} from './homes.ts'
import {forRange, larger} from './math.ts'
import {squares} from './shelf.ts'
import {FIELD} from './survey.ts'
import {HZ} from './wire.ts'

import {createTestLand} from '#test/land.ts'

const FIELDS = Array.cartesianWith(Array.range(-5, 5), Array.range(-5, 5), (i, j) => ({i, j}))

it('shows a company from afar where the fight will have it, and leaves it to the fight from then on', () => {
	const country = new Country(Function.constant(1))
	const land = country.land(createTestLand())
	const fight = pipe(
		FIELDS,
		Array.map(at => country.field(at.i, at.j).fight),
		Array.getSomes,
		Array.findFirst(one => Array.isReadonlyArrayNonEmpty(one.beat)),
		Option.getOrThrow
	)
	// Nobody stands where the land round him is not known yet.
	for (const near of squares(fight.at, FIELD, FIELD)) country.field(near[0], near[1])
	const folk = new Folk(land)
	const at = {x: fight.at.x + 40, z: fight.at.z}
	function watch(from: number, seconds: number, view: Partial<View> = {}) {
		forRange(0, seconds * 60, picture => {
			folk.step({awake: [], cleared: Function.constFalse, ...view, ...at, tick: from + picture * 2})
		})
	}
	function company() {
		return Array.filter(
			folk.bodies,
			one => exactHypot(one.body.place.x - fight.at.x, one.body.place.z - fight.at.z) < 22
		)
	}
	watch(0, 12)
	assert.strictEqual(company().length, fight.population.length)
	const homes = homesOf(land, fight, 12)
	const strayed = Array.map(company(), one =>
		Array.reduce(
			homes,
			Infinity,
			(near, home) => -larger(-near, -exactHypot(one.body.place.x - home.x, one.body.place.z - home.z))
		)
	)
	assert.isBelow(Array.reduce(strayed, 0, larger), 2.5)
	// One of them has fallen in the fight: nobody stands in for the dead.
	watch(12 * HZ, 1, {awake: [{dead: true, key: fight.key}]})
	assert.strictEqual(company().length, 0)
	watch(13 * HZ, 6)
	assert.strictEqual(company().length, 0)
	watch(19 * HZ, 24)
	assert.strictEqual(company().length, fight.population.length)
	watch(43 * HZ, Number.increment(1), {cleared: Function.constTrue})
	assert.strictEqual(folk.bodies.length, 0)
})
