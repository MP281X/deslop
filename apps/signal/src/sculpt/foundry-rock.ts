// The rock the foundry is built between: columns on both sides and round the horizon, and the hollow over the pouring lane.
import {Array, Number, Struct, pipe} from 'effect'

import {WEAR, skip} from './foundry-clay.ts'
import type {Clay, Rounded} from './foundry-clay.ts'
import {Dice, frame} from './vectors.ts'

import {UP, add} from '#hero/frames.ts'
import {forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const SIDES = 7

function ringOf(corners: readonly Vec3[]) {
	return (index => corners[index % corners.length] ?? [0, 0, 0]) satisfies Rounded
}

// A column with `at` in the middle of its top; it never comes near the lane.
function raise(clay: Clay, dice: Dice, at: Vec3, size: Vec3) {
	const [wide, deep, high] = size
	const right = at[0] > 0 && at[2] > -68 ? Number.max(at[0], 44 + wide) : at[0]
	const x = right < 0 && at[2] > -85 && at[2] < -23 ? Number.min(right, -22 - 1.6 * wide) : right
	const spot = frame([x, at[1], at[2]], dice.within(-0.38, 0.38))
	const corners = Array.makeBy(SIDES, index => {
		const turn = (2 * Math.PI * index) / SIDES
		const u = Math.cos(turn) * wide
		const v = -Math.sin(turn) * deep
		const root = spot(u * 1.26, -high, v * 1.27)
		return {
			ledge: spot(u, -dice.within(2, 8), v),
			peak: spot(u * dice.within(0.31, 0.77) + 1.8, dice.within(-3.7, 3.8), v * dice.within(0.39, 0.92)),
			rind: spot(u * 1.12, -high * 0.23 + dice.within(-2.2, 3.8), v * 1.13),
			root,
			step: spot(u * 1.38, -high * 0.23 + dice.within(-1.7, 1.1), v * 1.32)
		}
	})
	const root = ringOf(Array.map(corners, Struct.get('root')))
	const step = ringOf(Array.map(corners, Struct.get('step')))
	const rind = ringOf(Array.map(corners, Struct.get('rind')))
	const ledge = ringOf(Array.map(corners, Struct.get('ledge')))
	const peak = ringOf(Array.map(corners, Struct.get('peak')))
	clay.wall(SIDES, root, step, WEAR.rock)
	clay.wall(SIDES, step, rind, WEAR.rock)
	clay.wall(SIDES, rind, ledge, WEAR.rock)
	clay.wall(SIDES, ledge, peak, WEAR.rock)
	forRange(1, Number.decrement(SIDES), index => {
		clay.face([ledge(0), ledge(Number.increment(index)), ledge(index)], WEAR.rock)
		clay.face([peak(0), peak(index), peak(Number.increment(index))], WEAR.rock)
	})
}

// One of the columns that rolled a shade of its own before it was raised.
function column(clay: Clay, dice: Dice, at: Vec3, size: Vec3) {
	skip(dice, 1)
	raise(clay, dice, at, size)
}

// Both sides of the valley, and what closes it far off.
export function raiseValley(clay: Clay, dice: Dice) {
	forRange(0, 51, () => {
		const z = dice.within(-152, -12)
		const spread = dice.within(0.9, 1.13)
		column(
			clay,
			dice,
			[(-12 + z * 0.229) * spread - 4, dice.within(17, 52), z],
			[dice.within(2.7, 9.37), dice.within(2.85, 9.74), 82]
		)
		column(
			clay,
			dice,
			[(23 - z * 0.51) * spread + 5, dice.within(9, 53), z],
			[dice.within(2.7, 8.7), dice.within(3.8, 9), 88]
		)
		column(
			clay,
			dice,
			[dice.within(-74, 105), dice.within(15, 38), dice.within(-188, -141)],
			[dice.within(1, 7), dice.within(3, 10), 98]
		)
	})
}

// Lower rock closer to the road, and the ridge behind it.
export function raiseShoulders(clay: Clay, dice: Dice) {
	forRange(0, 18, index => {
		const z = -14 - index * 2.83
		column(clay, dice, [-12 + z * 0.172, dice.within(14, 32), z], [dice.within(2.5, 6.34), dice.within(3.41, 6.68), 63])
		if (index <= 5) return
		column(clay, dice, [24.1 - z * 0.479, dice.within(10, 32), z], [dice.within(3, 5.41), dice.within(3.2, 6.4), 53])
	})
	forRange(0, 7, index => {
		raise(
			clay,
			dice,
			[-29 + dice.within(-9, 6), dice.within(29, 53), -59 - index * 6.4],
			[dice.within(6, 11), dice.within(3, 7), 86]
		)
	})
	forRange(0, 19, () => {
		const x = dice.within(-65, 67)
		if (Math.abs(x - 7) < 22) return
		raise(clay, dice, [x, dice.within(22, 51), dice.within(-153, -128)], [dice.within(1.6, 5.4), dice.within(2, 6), 83])
	})
}

export function raiseBack(clay: Clay, dice: Dice) {
	forRange(0, 21, () => {
		const x = dice.within(18, 76)
		column(
			clay,
			dice,
			[x, dice.within(19.2, 36) - Math.abs(x - 50) * 0.186, dice.within(-142, -109)],
			[dice.within(2.4, 6.3), dice.within(2.9, 5.7), 54]
		)
	})
}

// All the way round, so the world never shows its end.
export function raiseHorizon(clay: Clay, dice: Dice) {
	const places = new Dice(66_661)
	forRange(0, 68, index => {
		const angle = Math.PI * (-0.55 + index * 0.0164)
		const wide = 5 + places.roll() * 10
		const at: Vec3 = [Math.sin(angle) * 69, 9 + places.roll() * 36, Math.cos(angle) * 53 + (-9 + places.roll() * 13)]
		skip(places, 1)
		raise(clay, dice, at, [wide, wide, 78])
	})
}

// The hanging face the ribs over the pouring lane grow from.
export function buildCave(clay: Clay, dice: Dice) {
	const rows = Array.makeBy(29, row => {
		const z = -2 - row * 0.68
		const inward = Number.max(0, -z - 9) * 0.31
		return Array.makeBy(20, index => {
			const turn = ((index / 19) * Math.PI) / 2
			const at: Vec3 = [
				-10.64 + 9.92 * (1 - Math.cos(turn)) + dice.within(-0.26, 0.27) - inward,
				2.27 + 7.86 * Math.sin(turn) + dice.within(-0.25, 0.25),
				z
			]
			// The shade each of its faces once had.
			if (index > 0 && row > 0) skip(dice, 1)
			return at
		})
	})
	Array.forEach(rows, (row, index) => {
		const last = index === Number.decrement(rows.length)
		const along = Array.zip(row, Array.drop(row, 1))
		for (const before of Array.fromNullishOr(rows[Number.decrement(index)])) {
			for (const pair of Array.zip(along, Array.zip(before, Array.drop(before, 1)))) {
				clay.face([pair[1][0], pair[1][1], pair[0][1], pair[0][0]], WEAR.rock)
			}
		}
		if (last) {
			for (const pair of along) clay.face([pair[0], pair[1], add(pair[1], UP, 5), add(pair[0], UP, 5)], WEAR.rock)
		}
		for (const before of Array.fromNullishOr(rows[Number.decrement(index)])) {
			for (const pair of pipe(row, Array.takeRight(1), Array.zip(Array.takeRight(before, 1)))) {
				clay.face([pair[0], pair[1], add(pair[1], [0.09, 6, 0]), add(pair[0], [0.05, 6, 0])], WEAR.rock)
			}
			for (const pair of pipe(row, Array.take(1), Array.zip(Array.take(before, 1)))) {
				clay.face([pair[0], pair[1], add(pair[1], UP, -10), add(pair[0], UP, -10)], WEAR.rock)
			}
		}
	})
}
