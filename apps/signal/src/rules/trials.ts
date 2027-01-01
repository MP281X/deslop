// Two of the three trials whose altar is not simply there. One stands on a tower whose stair has broken off halfway,
// one behind four walls with every gate shut and one corner fallen in.
import {Array, Function, Number} from 'effect'

import {Facing} from './mason.ts'
import type {PartName} from './mason.ts'
import {forRange} from './math.ts'
import type {Yard} from './yard.ts'

// Up to where a jump carries, with something to spare.
const RISE = 0.9
const SIDES = [
	{facing: Facing.Up, u: 0, v: 1},
	{facing: Facing.Back, u: -1, v: 0},
	{facing: Facing.Down, u: 0, v: -1},
	{facing: Facing.On, u: 1, v: 0}
] as const
// Metres of the tower's plinth, of its balcony and of its platform over the court.
export const BASE = 3.4
export const BALCONY = 7.9
export const CROWN = 10.6

// Dressed stone round a square block, so many panels to a side.
function clad(
	m: Yard,
	block: {readonly half: number; readonly high: number; readonly panels: number; readonly y: number},
	part: () => PartName
) {
	const width = (block.half * 2) / block.panels
	for (const side of SIDES) {
		forRange(0, block.panels, k => {
			const along = (k + 0.5) * width - block.half
			const out = block.half - 0.6
			m.put(part(), {u: side.u * out + side.v * along, v: side.v * out + side.u * along, y: block.y}, side.facing, [
				width,
				block.high,
				1.2
			])
		})
	}
}

// Up the stair and round the shaft from ledge to ledge. A rope saves the stair and the first half of the ledges.
export function ascent(m: Yard, y: number) {
	const top = y + BASE
	m.box({u: 0, v: 0}, [4.6, 4.6], [y - 0.6, top - 0.34], 'rampart')
	m.deck({u0: -4.6, u1: 4.6, v0: -4.6, v1: 4.6, y0: top - 0.34, y1: top})
	clad(m, {half: 4.6, high: BASE, panels: 3, y}, Function.constant('rampart'))
	// Two flights along the back wall, and a landing.
	forRange(0, 2, k => m.put('flight', {u: -2.8 + k * 3.2, v: -5.6, y: y + k * 1.7}, Facing.Back, [2, 1.7, 3.2]))
	forRange(0, 20, k =>
		m.solid(
			{u0: -4.4 + k * 0.32, u1: -4.08 + k * 0.32, v0: -6.6, v1: -4.6, y0: y - 0.6, y1: y + Number.increment(k) * 0.17},
			'flight'
		)
	)
	m.put('pier', {u: 3, v: -5.6, y: y - 0.2}, Facing.Down, [2, BASE + 0.2, 2])
	m.box({u: 3, v: -5.6}, [1, 1], [y - 0.6, top], 'pier')
	const course = (CROWN - 0.9 - BASE) / 2
	clad(m, {half: 2.9, high: course, panels: 2, y: top}, Function.constant('rampart_b'))
	clad(m, {half: 2.9, high: course, panels: 2, y: top + course}, () => (m.roll() < 0.4 ? 'window_b' : 'rampart'))
	m.box({u: 0, v: 0}, [2.9, 2.9], [top, y + CROWN - 0.5], 'pier')
	// Each a jump over the last. The first two stand on the plinth, the others leave room to pass below.
	Array.forEach(
		[
			{deep: RISE, long: 1.1, out: 0.8, u: 3.7, v: -1.5},
			{deep: 2 * RISE, long: 1.1, out: 0.8, u: 3.7, v: 1.7},
			{deep: 0.6, long: 1.1, out: 0.8, u: 1.6, v: 3.7},
			{deep: 0.6, long: 1.1, out: 0.8, u: -1.8, v: 3.7},
			{deep: 0.7, long: 1.9, out: 1.1, u: -4, v: 0},
			{deep: 0.6, long: 1.1, out: 0.8, u: -1.7, v: -3.7},
			{deep: 0.6, long: 1.1, out: 0.8, u: 1.5, v: -3.7}
		],
		(ledge, k) => {
			const high = top + RISE * Number.increment(k)
			const half =
				Math.abs(ledge.u) > Math.abs(ledge.v) ? ([ledge.out, ledge.long] as const) : ([ledge.long, ledge.out] as const)
			m.put('pier', {...ledge, y: high - ledge.deep}, Facing.Down, [half[0] * 2, ledge.deep, half[1] * 2])
			m.box(ledge, half, [high - ledge.deep, high], 'pier')
		}
	)
	// The platform, what is left of its vault, and the flag that shows it from afar.
	m.put('pier', {u: 0, v: 0, y: y + CROWN - 0.9}, Facing.Down, [5.8, 0.5, 5.8])
	m.deck({u0: -3, u1: 3, v0: -3, v1: 3, y0: y + CROWN - 0.5, y1: y + CROWN})
	m.put('vault_rib', {u: -0.2, v: 2.5, y: y + CROWN - 0.1}, Facing.Up, [6, 6.5, 0.8])
	m.box({u: -2.8, v: 2.5}, [0.39, 0.4], [y + CROWN, y + CROWN + 2.8])
	m.box({u: -0.6, v: 2.5}, [1.1, 0.31], [y + CROWN + 4.4, y + CROWN + 5.9])
	m.put('mast', {u: -2.6, v: -2.6, y: y + CROWN - 0.2}, Facing.Down, [1.1, 8, 1.1])
	m.box({u: -2.6, v: -2.6}, [0.4, 0.4], [y + CROWN - 0.2, y + CROWN + 1.6], 'column')
}

// Whoever knocks at the gates meets the guard. Whoever walks round finds the way he did not close.
export function sanctuary(m: Yard, y: number) {
	const half = 8.4
	const hand = m.roll() < 0.5 ? -1 : 1
	const fallen = Math.floor(m.roll(1, 4))
	Array.forEach(SIDES, (side, nth) => {
		function spot(along: number, off: number) {
			const across = half - 0.6 + off
			return {u: side.u * across + Math.abs(side.v) * along, v: side.v * across + Math.abs(side.u) * along}
		}
		function halves(along: number, deep: number) {
			return side.u === 0 ? ([along, deep] as const) : ([deep, along] as const)
		}
		forRange(0, 6, k => {
			const along = (k - 2.5) * 2.8
			if (k === 2 || k === 3) return
			const at = spot(along, 0)
			if (nth === fallen && k === (hand > 0 ? 4 : 1)) {
				// A sill of rubble in the breach, and a stone on either side of it to climb by.
				m.put('ruin_a', {...at, y: y - 1.3}, side.facing, [2.8, 3.4, 1.2])
				m.box(at, halves(1.4, 0.6), [y - 0.6, y + 1.5])
				for (const off of [-1.3, 1.3]) {
					const stone = spot(along, off)
					m.put('stump', {...stone, y: y - 0.3}, side.facing, [2.2, 1.05, 1.4])
					m.box(stone, halves(1.1, 0.7), [y - 0.6, y + 0.75], 'fallen')
				}
				return
			}
			m.put(m.roll() < 0.3 ? 'rampart_b' : 'rampart', {...at, y}, side.facing, [2.8, 3.4, 1.2])
			m.box(at, halves(1.4, 0.6), [y - 0.6, y + 3.4], 'rampart')
			m.put('parapet', {...spot(along, 0.35), y: y + 3.4}, side.facing, [2.8, 1, 0.42])
			m.box(spot(along, 0.35), halves(1.4, 0.21), [y + 3.4, y + 4.4], 'parapet')
		})
		const middle = spot(0, 0)
		m.put('gate', {...middle, y}, side.facing, [5.6, 6.8, 1.8])
		m.put('partition', {...middle, y}, side.facing, [3.4, 4.4, 0.4])
		m.box(middle, halves(2.8, 0.7), [y - 0.6, y + 5.6], 'perch')
	})
	for (const u of [-1, 1]) {
		for (const v of [-1, 1]) {
			const corner = {u: u * (half - 0.4), v: v * (half - 0.4)}
			m.put('stump', {...corner, y: y - 0.4}, Facing.Down, [2.6, 7.4, 2.8])
			m.box(corner, [1.3, 1.4], [y - 0.6, y + 7], 'stump')
		}
	}
	m.arcade({u: 0, v: -5}, Facing.Up, y, [-1, 1])
	// Out of the way of whoever climbs in.
	const breach = SIDES[fallen] ?? SIDES[0]
	const near = {u: breach.u === 0 ? hand : breach.u, v: breach.v === 0 ? hand : breach.v}
	// Against the wall: nobody squeezes past it.
	m.thing('basin', {u: near.u * -5.95, v: 3.6, y}, Facing.Down, [2.4, 1.1, 2.4])
	m.thing('statue', {u: near.u * -3.25, v: near.v * -3.55, y}, Facing.Down, [1.2, 3.1, 1.2])
}
