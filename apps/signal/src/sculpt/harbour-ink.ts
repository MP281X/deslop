// Small things in the water beside the first way.
import {Number} from 'effect'

import {KIND} from './harbour-clay.ts'
import type {Clay} from './harbour-clay.ts'
import {GROYNE_LINE} from './harbour-ways.ts'

import {UP, add} from '#hero/frames.ts'
import {forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// Fingers of old timber that curl out of the water beside the way.
export function fingers(clay: Clay) {
	forRange(0, 4, index => {
		const x = -6.6 - index * 1.5
		const z = -6 - index * 0.91
		function knuckle(step: number) {
			const t = step / 7
			return [x + 1.73 * t * t, -3.15 + (1.83 + index * 0.147) * Math.sin(1.67 * t), z + 0.29 * t] satisfies Vec3
		}
		forRange(0, 7, step => {
			clay.stroke(knuckle(step), knuckle(Number.increment(step)), {
				end: 0.42 * (1 - Number.increment(step) / 7),
				kind: KIND.timber,
				radius: 0.42 * (1 - step / 7),
				shade: 0.72,
				sides: 7
			})
			clay.smear(knuckle(step), knuckle(Number.increment(step)), 0.38 * (1 - step / 7))
		})
	})
	forRange(0, 8, index => {
		const from = [-9 + index * 0.65, -2.56, -6 + index * 0.21] satisfies Vec3
		const to = add(from, [clay.dice.within(0.39, 2.4), 0.15, -0.22])
		clay.quad([from, to, add(to, [0, -0.07, 0.62]), add(from, [0, 0, 0.62])], {kind: KIND.streak, shade: 0.87})
	})
}

// Fine black runnels where the ship is still bleeding back into the water.
export function runnels(clay: Clay) {
	forRange(0, 104, index => {
		const along = clay.dice.within(0.35, GROYNE_LINE.long)
		const angle = GROYNE_LINE.angle(along)
		const side = index % 2 === 0 ? -1 : 1
		const from = add(GROYNE_LINE.place(along), [1.51 * side * Math.cos(angle), -0.102, -1.49 * side * Math.sin(angle)])
		const size = [clay.dice.within(0.12, 1.42), clay.dice.within(0.012, 0.046)] as const
		const to = add(from, [clay.dice.within(-0.16, 0.06), -size[0], 0.09])
		clay.stroke(from, to, {end: 0.002, radius: size[1], sides: 3})
		clay.stroke(add(to, UP, -0.08), add(to, UP, -0.16), {end: 0.001, radius: 0.009, sides: 3})
	})
}
