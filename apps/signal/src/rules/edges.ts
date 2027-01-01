// The other side of a street that has houses on one side only: town wall, arcade, stalls and low parapets by turns, so
// that a gate closes something and nobody walks along the rim of a meadow. Open where an alley comes out.
import {Number} from 'effect'

import {STOREY} from './house.ts'
import {Facing} from './mason.ts'
import type {Mason} from './mason.ts'
import {forRange, larger} from './math.ts'
import {Yard} from './yard.ts'

const DEEP = 1.2
// Half of what stays open before an alley.
const OPEN = 2.4

// The street's edge: where it runs, how high, and on which side of it is outside.
export type Edge = {
	readonly alley: number
	readonly length: number
	readonly side: typeof Facing.Down | typeof Facing.Up
	readonly v: number
	// The end the water runs past, which stays open: below nought where there is none.
	readonly wet: number
	readonly y: number
}
type Bay = {readonly edge: Edge; readonly out: number; readonly u: number; readonly width: number}

function wall(m: Yard, bay: Bay) {
	const n = larger(1, Number.round(bay.width / 2.8, 0))
	const width = bay.width / n
	const v = bay.edge.v + (bay.out * DEEP) / 2
	m.box({u: bay.u, v}, [bay.width / 2, DEEP / 2], [bay.edge.y - 1.6, bay.edge.y + STOREY], 'rampart')
	// Dressed on both faces: it is seen from the land as well.
	for (const face of [
		{by: 1, facing: Facing.Up},
		{by: -1, facing: Facing.Down}
	]) {
		forRange(0, n, k =>
			m.put(
				m.roll() < 0.3 ? 'rampart_b' : 'rampart',
				{u: bay.u + (k + 0.5) * width - bay.width / 2, v: v + (face.by * DEEP) / 4, y: bay.edge.y},
				face.facing,
				[width, STOREY, DEEP / 2]
			)
		)
	}
}
function parapet(m: Yard, bay: Bay) {
	const n = larger(1, Number.round(bay.width / 3.1, 0))
	const width = bay.width / n
	const v = bay.edge.v + bay.out * 0.21
	m.box({u: bay.u, v}, [bay.width / 2, 0.21], [bay.edge.y - 1.6, Number.increment(bay.edge.y)], 'parapet')
	forRange(0, n, k =>
		m.put('parapet', {u: bay.u + (k + 0.5) * width - bay.width / 2, v, y: bay.edge.y}, Facing.Down, [width, 1, 0.42])
	)
}

// By turns, never the same twice running.
const KINDS = [
	(m: Yard, bay: Bay) => {
		m.arcade({u: bay.u, v: bay.edge.v + bay.out * 0.5}, bay.edge.side, bay.edge.y, [-0.5, 0.5])
	},
	(m: Yard, bay: Bay) => {
		m.stall({u: bay.u + 0.45, v: bay.edge.v + bay.out * 1.1}, Facing.Down, bay.edge.y - 0.19)
		m.thing('crates', {u: bay.u - 2.12, v: bay.edge.v + bay.out, y: bay.edge.y - 0.19}, Facing.Down, [1.5, 1.4, 1.1])
	},
	parapet,
	wall,
	(m: Yard, bay: Bay) => {
		parapet(m, bay)
		m.mast({u: bay.u + bay.width / 2 - 0.8, v: bay.edge.v + bay.out * 1.4}, bay.edge.y)
	}
] as const

// One stretch of it, walled where it meets the end of the street.
function stretch(m: Yard, edge: Edge, from: number, to: number) {
	const long = to - from
	if (long < 3) return
	const n = larger(1, Number.round(long / 6.2, 0))
	const width = long / n
	const first = Math.floor(m.roll(0, KINDS.length))
	const step = m.roll() < 0.5 ? 1 : 2
	const last = from > 0 ? Number.decrement(n) : 0
	forRange(0, n, k => {
		const bay = {edge, out: edge.side === Facing.Down ? -1 : 1, u: from + (k + 0.5) * width, width}
		if (width < 5.85) parapet(m, bay)
		else if (k !== last) KINDS[(first + k * step) % KINDS.length]?.(m, bay)
		else if (edge.wet !== (from > 0 ? edge.length : 0)) wall(m, bay)
	})
}

export function edgeOf(m: Mason, key: readonly [number, number, number], edge: Edge) {
	const yard = new Yard(m.frame, key, m.style)
	stretch(yard, edge, 0, edge.alley - OPEN)
	stretch(yard, edge, edge.alley + OPEN, edge.length)
	m.take(yard)
}
