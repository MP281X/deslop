// From the first step to the gate, and the shore on both sides of it.
import type {Clay} from './harbour-clay.ts'
import {gate} from './harbour-gate.ts'
import {fingers, runnels} from './harbour-ink.ts'
import {deck, road} from './harbour-piers.ts'
import {foam, rock, sail, wreck} from './harbour-ships.ts'
import {GROYNE_LINE} from './harbour-ways.ts'

import {forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

export function buildNear(harbour: Clay) {
	harbour.setSolid({isSolid: true})
	road(harbour, {
		halfWidth: 1.43,
		line: GROYNE_LINE,
		post: along => {
			if (along < 1 && along > -4) return 0.13
			return along > 2 && along < 6 ? 0.29 : harbour.dice.within(0.31, 0.52)
		},
		rim: 0.47,
		start: -6.8
	})
	harbour.finish()
	deck(harbour, [6.4, 0, -13.28], 8.5, 4.5)
	gate(harbour)
	harbour.employ(
		{at: [4.33, 0, -12.47], dress: 3, kind: 'smith', yaw: -1.6},
		{at: [2.87, 0, -13.95], dress: 0, kind: 'idle', yaw: 1.04}
	)
	harbour.crate([3.42, 0, -12.47], 0.84, 0.19)
	harbour.crate([3.15, 0, -13.23], 0.65, 0.19)
	harbour.crate([9.36, 0, -11.82], 0.81, 0.19)
	harbour.crate([9.87, 0, -12.4], 0.74, 0.19)
	harbour.fence([2.15, 0, -11.03], [5.54, 0, -11.03])
	harbour.fence([8.49, 0, -11.03], [10.65, 0, -11.03])
	harbour.fence([10.65, 0, -11.03], [10.65, 0, -15.53])
	sail(harbour, [2.24, 2.67, -11.13], [4.92, 2.96, -11.27], 0.89, 1.12)
	harbour.beam([2.24, -3, -11.13], [2.24, 2.74, -11.13], {height: 0.14, width: 0.12})
	harbour.beam([4.92, -3, -11.27], [4.92, 3.01, -11.27], {height: 0.14, width: 0.11})
	harbour.finish()
	harbour.setSolid({isSolid: false})
	wreck(harbour, [-13.3, -2.86, -28], -0.22, [15, 1.56, 2.72], {isBare: true, tilt: -0.136})
	wreck(harbour, [-17, -2.98, -14], 0.37, [12, 1.32, 2.26], {isBare: true, tilt: 0.17})
	wreck(harbour, [20, -2.37, -12], 0.3, [17, 3.44, 2.1], {isBare: true, tilt: 0.14})
	forRange(0, 10, index => {
		const at = [
			index < 4 ? harbour.dice.within(-15, -8) : harbour.dice.within(10, 16),
			-5,
			index < 4 ? harbour.dice.within(-14, -8) : harbour.dice.within(-8, -3)
		] satisfies Vec3
		rock(
			harbour,
			at,
			[harbour.dice.within(0.81, 2.09), harbour.dice.within(2.13, 4.18), harbour.dice.within(0.7, 1.97)],
			0.55
		)
	})
	fingers(harbour)
	harbour.finish()
	forRange(0, 9, () => {
		const x = harbour.dice.within(-18, 20)
		const z = harbour.dice.within(-28, -20)
		const half = harbour.dice.within(2.4, 6.12) / 2
		foam(harbour, [x - half, -2.1, z], [x + half, -2.21, z - 0.54], 0.58, 6)
	})
	harbour.finish()
	runnels(harbour)
	harbour.finish()
}
