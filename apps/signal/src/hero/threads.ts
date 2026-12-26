// How the cloak is woven: which knots a thread joins, and where the cloth can touch a limb.
import {Array, Number, Option, pipe} from 'effect'

import {COLUMNS, ROWS, Spot, Thread} from './weave.ts'
import type {Knot} from './weave.ts'

import {lerp} from '#rules/math.ts'

// Metres of cloth in each column, from the right to the left: the corners trail.
const LONG = [1.66, 1.61, 1.58, 1.57, 1.57, 1.58, 1.61, 1.66]
// Cloth between two columns at the shoulders and at the hem, and how much of it they keep when pushed together.
const WIDE = {hem: 0.27, kept: 0.5, neck: 0.095}
// How much a column dislikes a sharp bend.
const STIFF = 0.5
// Metres of cloth between two knots of each column.
export const SEGMENTS = Array.map(LONG, metres => metres / Number.decrement(ROWS))

function widthAt(row: number) {
	return lerp(WIDE.neck, WIDE.hem, row / Number.decrement(ROWS))
}

// The knots around one: those above it, and to its left while that hangs on the same tail. Below the third row each tail hangs on its own.
function around(knots: readonly Knot[], knot: Knot) {
	const index = knot.row * COLUMNS + knot.column
	const isTorn = knot.row > 3 && knot.column % 2 === 1
	const left = Number.increment(index)
	const above = Array.get(knots, index - COLUMNS)
	return {
		above,
		higher: Array.get(knots, index - 2 * COLUMNS),
		square: Option.filter(
			Option.all({above, aboveLeft: Array.get(knots, left - COLUMNS), left: Array.get(knots, left)}),
			() => knot.column < Number.decrement(COLUMNS) && !isTorn
		)
	}
}

export function threadsOf(knots: readonly Knot[]) {
	return Array.flatMap(knots, knot => {
		const near = around(knots, knot)
		const segment = SEGMENTS[knot.column] ?? 0
		const wide = widthAt(knot.row)
		const slant = {longest: Math.hypot(segment, (wide + widthAt(Number.decrement(knot.row))) / 2) * 1.03, shortest: 0}
		return [
			...Array.map(
				Option.toArray(near.above),
				above => new Thread([above, knot], {longest: segment, shortest: segment * 0.86}, 1)
			),
			...Array.flatMap(Option.toArray(near.square), square => [
				new Thread([knot, square.left], {longest: wide, shortest: wide * WIDE.kept}, 0.5),
				new Thread([square.above, square.left], slant, 0),
				new Thread([square.aboveLeft, knot], slant, 0)
			]),
			...Array.map(
				Option.toArray(near.higher),
				higher => new Thread([higher, knot], {longest: segment * 2, shortest: segment * 1.72}, STIFF)
			)
		]
	})
}

// Of one row below the shoulders.
export function spotsOf(knots: readonly Knot[], row: number) {
	return pipe(
		knots,
		Array.filter(knot => knot.row === row),
		Array.flatMap(knot => {
			const near = around(knots, knot)
			return [
				new Spot([knot, knot, knot, knot]),
				...Array.map(Option.toArray(near.above), above => new Spot([above, knot, knot, above])),
				...Array.flatMap(Option.toArray(near.square), square => [
					new Spot([knot, square.left, square.left, knot]),
					new Spot([square.above, square.aboveLeft, knot, square.left])
				])
			]
		})
	)
}
