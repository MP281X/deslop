// What lies on the lane: plates that mend it, prints of coal, and splashes knocked up against the kerb.
import {Array} from 'effect'

import {WEAR, skip} from './foundry-clay.ts'
import type {Clay} from './foundry-clay.ts'
import type {Cut} from './foundry-decks.ts'
import {Dice, frame} from './vectors.ts'

import {UP} from '#hero/frames.ts'
import {forRange} from '#rules/math.ts'

type Place = {readonly angle: number; readonly spot: ReturnType<typeof frame>}

function mend(clay: Clay, place: Place, wide: number, deep: number) {
	const spot = place.spot
	clay.box(spot(0, 0.067, 0), [wide, 0.058, deep], WEAR.iron, place.angle)
	for (const side of [-1, 1]) {
		clay.box(spot(side * (wide / 2 - 0.055), 0.103), [0.113, 0.046, deep + 0.045], WEAR.iron, place.angle)
		if (side === 1) clay.box(spot(0, 0.103, -deep / 2 + 0.065), [wide, 0.042, 0.12], WEAR.iron, place.angle)
		for (const end of [-1, 1]) {
			clay.stub(spot(side * (wide / 2 - 0.053), 0.116, end * (deep / 2 - 0.088)), 0.027, 0.039, 0.035, 7, WEAR.iron)
		}
	}
}

function print(clay: Clay, place: Place, wide: number, deep: number, height: number) {
	const y = height - 0.071
	const x = wide / 2
	const z = deep / 2
	const spot = place.spot
	clay.put([spot(-x, y, z), spot(x, y, z), spot(x, y, -z), spot(-x, y, -z)], UP, WEAR.cinder)
}

function splash(clay: Clay, dice: Dice, place: Place) {
	const size = dice.within(0.021, 0.088)
	const x = dice.within(-0.47, 0.37)
	const at = place.spot(x, 0.064, dice.within(-0.23, 0.25))
	if (dice.roll() <= 0.97) skip(dice, 1)
	clay.stub(at, size * 0.64, size, size * 0.53, 4, dice.roll() > 0.97 ? WEAR.glow : WEAR.iron)
}

export function scatterTools(clay: Clay, lane: readonly Cut[]) {
	const dice = new Dice(4463)
	function on(index: number, aside: number, turn: number) {
		return Array.map(Array.fromNullishOr(lane[index]), cut => {
			const angle = cut.angle + turn
			return {angle, spot: frame(cut.spot(cut.width * aside), angle)} satisfies Place
		})
	}
	for (const index of [6, 8, 13, 16, 23, 27, 29]) {
		const side = dice.roll() > 0.5 ? 1 : -1
		const aside = side * dice.within(0.31, 0.63)
		for (const place of on(index, aside, dice.within(-0.22, 0.19))) {
			mend(clay, place, dice.within(0.75, 1.08), dice.within(0.68, 0.92))
		}
		const far = side * dice.within(0.72, 0.79)
		for (const place of on(index, far, dice.within(-0.26, 0.34))) {
			print(clay, place, dice.within(0.8, 1.26), 0.65, 0.109)
		}
		skip(dice, 1)
	}
	for (const place of on(5, -0.51, 0.19)) mend(clay, place, 1.37, 1.07)
	for (const pair of [
		[5, 0.509, 0.71, 1.97, 1.14, 0.118],
		[6, 0.691, 0.17, 0.86, 0.94, 0.131],
		[7, 0.745, 0.87, 0.86, 0.97, 0.129],
		[4, 0.486, 0.17, 1.65, 0.74, 0.124],
		[5, 0.3, 0.38, 0.5, 0.57, 0.134],
		[4, 0.69, 0.22, 0.71, 0.83, 0.133],
		[11, -0.72, 0.23, 1.32, 0.89, 0.132],
		[17, 0.68, 0.33, 1.67, 0.88, 0.134]
	] as const) {
		for (const place of on(pair[0], pair[1], pair[2])) print(clay, place, pair[3], pair[4], pair[5])
	}
	forRange(0, 20, () => {
		const index = Math.floor(dice.within(3, 30))
		const aside = (dice.roll() > 0.5 ? 1 : -1) * dice.within(0.61, 0.85)
		for (const place of on(index, aside, dice.within(-0.66, 0.59))) {
			forRange(0, 8, () => {
				splash(clay, dice, place)
			})
		}
	})
}
