// The coast around the ways: wrecks, masts, the carcass of a giant ship, rocks, foam, and what lies about on the decks.
import {Array, Number, pipe} from 'effect'

import {KIND} from './harbour-clay.ts'
import type {Clay} from './harbour-clay.ts'
import {foam, mast, net, rib, rock, sail, wreck} from './harbour-ships.ts'

import {add} from '#hero/frames.ts'
import {forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// Weather side: shipyard, drying sails and an empty departure berth.
export function buildYard(clay: Clay) {
	forRange(0, 4, () => {
		rock(clay, [clay.dice.within(-15, -8), -4.2, clay.dice.within(5, 13)], [3.13, 4.4, 3.06])
	})
	wreck(clay, [6.41, -1.76, 10.84], 0.26, [14.33, 2.9, 3.44], {isBare: false, tilt: -0.06})
	wreck(clay, [-10.3, -2.16, 19.1], -0.33, [18.42, 2.7, 3.1], {isBare: false, tilt: 0.07})
	const near = mast(clay, [7.3, -3.3, 1.7], [7.7, 6.83, 2.86], {isBare: true, long: 3.8, width: 0.31})
	const far = mast(clay, [10.24, -3.3, -6.27], [10.78, 4.32, -6.22], {isBare: true, long: 3.14, width: 0.22})
	clay.cord(near[0], far[1], 0.036, 1.12)
	net(clay, near[0], far[1], 2)
	forRange(0, 5, () => {
		rock(
			clay,
			[clay.dice.within(6, 17), -4.1, clay.dice.within(-2, 6)],
			[clay.dice.within(1.4, 3.22), clay.dice.within(2.78, 4.68), 2.19]
		)
	})
	clay.finish()
}

// A giant ship carcass curls around, not across, the fighting floor.
export function buildCarcass(clay: Clay) {
	const spine = Array.makeBy(7, index =>
		rib(
			clay,
			[-7.3, -3.5, -21.3 - 3.23 * index],
			5.08 + index * 0.39 + Math.sin(index * 0.67) * 1.26,
			3.52 + Math.sin(index * 0.42) * 1.21,
			0.17
		)
	)
	pipe(
		spine,
		Array.zip(Array.drop(spine, 1)),
		Array.forEach((tips, index) => {
			clay.cord(tips[0], tips[1], 0.069, 0.55)
			if (index === 1 || index === 4) sail(clay, tips[0], tips[1], 2.08)
		})
	)
	clay.beam([-7.14, -1.18, -21], [-7.16, -1.41, -42], {height: 0.62, width: 0.61})
	clay.beam([-7.14, -0.06, -21], [-7.16, -0.2, -42], {height: 0.62, width: 0.61})
	wreck(clay, [17.57, -1.53, -26.12], -1.268, [18.79, 3.45, 3.09], {isBare: false, tilt: -0.063})
	wreck(clay, [19.84, -2, -42.9], 1.12, [15.67, 2.8, 3.52], {isBare: false, tilt: 0.066})
	forRange(0, 11, () => {
		rock(
			clay,
			[16 + clay.dice.within(3, 10), -4, clay.dice.within(-43, -14)],
			[clay.dice.within(1.5, 5.22), clay.dice.within(4.26, 13.43), clay.dice.within(2, 4.37)],
			0.24
		)
	})
	clay.finish()
}

// Beyond the fork a keel juts out of the paint between the paths.
export function buildFork(clay: Clay) {
	clay.setSolid({isSolid: true})
	wreck(clay, [2.21, -2.2, -50.32], 1.64, [8.48, 2.04, 1.39], {isBare: true, tilt: -0.147})
	clay.setSolid({isSolid: false})
	wreck(clay, [-11.23, -2.41, -48.12], -0.92, [14.42, 3.31, 2.74], {isBare: false, tilt: 0.06})
	forRange(0, 7, () => {
		rock(
			clay,
			[clay.dice.within(16, 23), -4.1, clay.dice.within(-61, -44)],
			[clay.dice.within(1.94, 4.43), clay.dice.within(5.5, 13.56), clay.dice.within(3.1, 4.61)]
		)
	})
	forRange(0, 4, index => {
		rib(clay, [13.6, -3.5, -46 - 4 * index], 9.12 + index * 1.74, 4.9, Math.PI - 0.17)
	})
	const near = mast(clay, [-6.81, -3, -56.11], [-6.83, 9.44, -56.6], {isBare: false, long: 5.67, width: 0.42})
	const far = mast(clay, [-6.52, -3, -62.87], [-6.87, 6.73, -62.97], {isBare: true, long: 3.67, width: 0.42})
	clay.cord(near[1], far[1], 0.067, 1.31)
	net(clay, near[1], far[1], 2.16)
	clay.finish()
}

export function buildBay(clay: Clay) {
	wreck(clay, [-12.44, -1.5, -77.23], -0.51, [19.6, 3.8, 4.41], {isBare: false, tilt: -0.15})
	wreck(clay, [14.16, -2.43, -74.26], 0.26, [17.4, 2.7, 3.41], {isBare: true, tilt: 0.05})
	forRange(0, 5, index => {
		rock(
			clay,
			[clay.dice.within(-17, -9), -5.3, -66 - index * 2.7],
			[clay.dice.within(3, 6.53), clay.dice.within(6.5, 16.56), clay.dice.within(4.1, 6.61)]
		)
	})
	forRange(0, 21, () => {
		const x = clay.dice.within(-16, 17)
		const z = clay.dice.within(-79, -21)
		foam(clay, [x, -2.1, z], [x + 5.33, -2.21, z - 0.66], 0.57, 5)
	})
	clay.finish()
}

// The circle of the fight, scuffed through the timbers: paint, not a raised disc.
function scuff(clay: Clay, level: number, radius: number, from: number, to: number) {
	const steps = 19
	function spot(step: number, out: number) {
		const angle = from + ((to - from) * step) / steps
		return [5 + Math.cos(angle) * out, level, -33.5 + Math.sin(angle) * out] satisfies Vec3
	}
	forRange(0, steps, step => {
		clay.quad(
			[
				spot(step, radius),
				spot(Number.increment(step), radius),
				spot(Number.increment(step), radius + 0.51),
				spot(step, radius + 0.51)
			],
			{kind: KIND.ring, patch: [step / steps, 0, Number.increment(step) / steps, 1]}
		)
	})
}

function splinters(clay: Clay, x: number, z: number) {
	const isTop = z < -50
	const level = isTop ? 1.49 : -0.815
	forRange(0, 20, index => {
		const way = clay.dice.within(0, 6.28)
		const far = clay.dice.within(0.3, 1.84)
		const at = [x + Math.cos(way) * far, level, z + Math.sin(way) * far] satisfies Vec3
		if (
			!(isTop
				? Number.between(at[0], {maximum: 7.76, minimum: -2.37})
				: Number.between(at[0], {maximum: 12.41, minimum: -2.37}) &&
					Number.between(at[2], {maximum: -24.76, minimum: -40.54}))
		) {
			return
		}
		clay.stroke(at, add(at, [clay.dice.within(-0.27, 0.26), 0.03, clay.dice.within(-0.12, 0.11)]), {
			end: 0.004,
			kind: index % 3 === 0 ? KIND.rope : KIND.timber,
			radius: clay.dice.within(0.014, 0.067),
			shade: 1.75,
			sides: 3
		})
	})
}

export function buildLast(clay: Clay) {
	scuff(clay, -0.817, 4.03, 0.96, 4.46)
	scuff(clay, -0.816, 4.17, 4.66, 6.84)
	splinters(clay, -1.6, -26)
	splinters(clay, 11.2, -39.3)
	splinters(clay, 11.3, -25.7)
	splinters(clay, -1.8, -37.21)
	splinters(clay, 6.8, -64.7)
	forRange(0, 4, index => {
		const x = 15.61 + index * 1.57
		const z = -54.16 + index * 1.31
		mast(clay, [x, -3, z], [Number.increment(x), 7 + index * 0.47, z + 1.11], {
			isBare: index % 2 === 0,
			long: 2.41,
			width: 0.19
		})
	})
	forRange(0, 3, () => {
		rock(
			clay,
			[clay.dice.within(-42, -33), -4.75, clay.dice.within(-30, 11)],
			[clay.dice.within(4.17, 8.2), clay.dice.within(6.3, 12.41), 3.04]
		)
	})
	clay.finish()
}
