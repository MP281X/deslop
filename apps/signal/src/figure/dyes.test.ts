import {assert, describe, it} from '@effect/vitest'

import {Array, HashSet, Number, Option, pipe} from 'effect'

import {channels, dyesOf} from './dyes.ts'

import {atNum} from '#rules/math.ts'
import {COLOURS, FRIENDS} from '#rules/wire.ts'

// The street's enemies: their marks, their warnings, and the page.
const ENEMY = [
	[0.93, 0.17, 0.08],
	[1, 0.235, 0.066],
	[1, 1, 0.985],
	[0.965, 0.93, 0.85]
]

type Paint = readonly number[]

function weighed(paint: Paint, by: Paint) {
	return Number.sumAll(Array.zipWith(paint, by, Number.multiply))
}

// As the shader has a cloak by day, in rain, at night and in the ink world.
function lit(paint: Paint) {
	return [
		paint,
		Array.zipWith(paint, [0.8, 0.83, 0.92], Number.multiply),
		Array.zipWith(paint, [0.5, 0.54, 0.8], (part, dark) => part * (dark * 0.55 + 0.45)),
		Array.map(paint, part => part * (0.81 + 0.23 * weighed(paint, [0.3, 0.59, 0.11])))
	]
}

// Oklab, in which equal steps look equal; half the lightness, which folds and shade change by themselves.
function seen(paint: Paint) {
	const light = Array.map(paint, part => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4))
	const cones = Array.map(
		[
			[0.4122, 0.5363, 0.0514],
			[0.2119, 0.6807, 0.1074],
			[0.0883, 0.2817, 0.63]
		],
		row => Math.cbrt(weighed(light, row))
	)
	return Array.map(
		[
			[0.1158, 0.4365, -0.0022],
			[1.978, -2.4286, 0.4506],
			[0.0259, 0.7828, -0.8087]
		],
		row => weighed(cones, row)
	)
}

// In the light in which they are the most alike.
function gap(a: readonly Paint[], b: readonly Paint[]) {
	return pipe(
		a,
		Array.zipWith(b, (one, other) => Math.hypot(...Array.zipWith(seen(one), seen(other), Number.subtract))),
		Array.reduce(Infinity, Number.min)
	)
}

describe('cloak dyes', () => {
	it('tells the first eight apart, and from an enemy, in every light', () => {
		const cloaks = Array.makeBy(COLOURS, colour => lit(channels(Option.getOrThrow(dyesOf(colour)).main)))
		Array.forEach(cloaks, (cloak, nth) => {
			for (const other of Array.drop(cloaks, Number.increment(nth))) assert.isAbove(gap(cloak, other), 0.1)
			for (const foe of ENEMY) assert.isAbove(gap(cloak, lit(foe)), 0.1)
		})
	})

	it('has a pair of dyes of his own for every place, and none for an enemy', () => {
		const pairs = Array.map(Array.range(0, Number.decrement(FRIENDS)), colour => Option.getOrThrow(dyesOf(colour)))
		assert.strictEqual(
			HashSet.size(HashSet.fromIterable(Array.map(pairs, dyes => dyes.main * 2 ** 24 + dyes.trim))),
			FRIENDS
		)
		assert.isTrue(Option.isNone(dyesOf(-1)))
		assert.closeTo(atNum(channels(0xff_80_00), 1), 0.5, 0.01)
	})
})
