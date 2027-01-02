// The open side of a street that has houses on one side only: low parapets, projecting lookout balconies, planter trees,
// covered market stalls, cloister arcades (on abbey towns) and gate battlements (on fortress bastions). Never blank walls.
import {Number, Schema} from 'effect'

import {STOREY} from './house.ts'
import {Facing} from './mason.ts'
import type {Mason} from './mason.ts'
import {forRange, larger} from './math.ts'
import {Yard} from './yard.ts'

const DEEP = 1.2
const GateEnd = Schema.Literals(['end', 'none', 'start'])
export type RimMode = typeof RimMode.Type
const RimMode = Schema.Literals(['battlement', 'cloister', 'market', 'promenade'])

// The street's edge: where it runs, how high, what gap stays open for the climbing avenue, and which side is outside.
export type Edge = {
	readonly gapFrom: number
	readonly gapTo: number
	readonly length: number
	readonly mode: RimMode
	readonly side: typeof Facing.Down | typeof Facing.Up
	readonly v: number
	// The end the water runs past, which stays open: below nought where there is none.
	readonly wet: number
	readonly y: number
}
type Bay = {readonly edge: Edge; readonly out: number; readonly u: number; readonly width: number}
type Run = {readonly from: number; readonly gateAt: typeof GateEnd.Type; readonly to: number}

function buttress(m: Yard, bay: Bay) {
	const n = larger(1, Number.round(bay.width / 2.8, 0))
	const width = bay.width / n
	const v = bay.edge.v + (bay.out * DEEP) / 2
	m.box({u: bay.u, v}, [bay.width / 2, DEEP / 2], [bay.edge.y - 2.4, bay.edge.y + STOREY], 'rampart')
	for (const face of [
		{by: 1, facing: Facing.Up},
		{by: -1, facing: Facing.Down}
	]) {
		forRange(0, n, k =>
			m.put(
				m.roll() < 0.25 ? 'rampart_b' : 'rampart',
				{u: bay.u + (k + 0.5) * width - bay.width / 2, v: v + (face.by * DEEP) / 4, y: bay.edge.y},
				face.facing,
				[width, STOREY, DEEP / 2]
			)
		)
	}
	m.put('parapet', {u: bay.u, v: bay.edge.v + bay.out * (DEEP - 0.21), y: bay.edge.y + STOREY}, Facing.Down, [
		bay.width,
		1,
		0.42
	])
	m.box(
		{u: bay.u, v: bay.edge.v + bay.out * (DEEP - 0.21)},
		[bay.width / 2, 0.21],
		[bay.edge.y + STOREY, Number.increment(bay.edge.y + STOREY)],
		'parapet'
	)
}

function parapet(m: Yard, bay: Bay) {
	const n = larger(1, Number.round(bay.width / 3.1, 0))
	const width = bay.width / n
	const v = bay.edge.v + bay.out * 0.21
	m.box({u: bay.u, v}, [bay.width / 2, 0.21], [bay.edge.y - 2, Number.increment(bay.edge.y)], 'parapet')
	forRange(0, n, k =>
		m.put('parapet', {u: bay.u + (k + 0.5) * width - bay.width / 2, v, y: bay.edge.y}, Facing.Down, [width, 1, 0.42])
	)
}

// Low stone balustrade with a warm street lantern post on the valley rim: opens the view while framing the foreground.
function lanternParapet(m: Yard, bay: Bay) {
	parapet(m, bay)
	const v = bay.edge.v + bay.out * 0.48
	m.put('post', {u: bay.u, v, y: bay.edge.y}, Facing.Down, [0.28, 3.3, 0.28])
	m.put('lamp', {u: bay.u, v: v - bay.out * 0.35, y: bay.edge.y + 2.9}, Facing.Down, [0.76, 0.98, 0.76])
}

// A stone balcony jutting out over the drop with a tall banner mast: foreground frame and valley overlook in one.
function balcony(m: Yard, bay: Bay) {
	const v0 = bay.out < 0 ? bay.edge.v - 2.4 : bay.edge.v
	const v1 = bay.out < 0 ? bay.edge.v : bay.edge.v + 2.4
	const half = bay.width * 0.44
	m.deck({u0: bay.u - half, u1: bay.u + half, v0, v1, y0: bay.edge.y - 0.4, y1: bay.edge.y})
	m.box({u: bay.u, v: (v0 + v1) / 2}, [half - 0.2, 0.9], [bay.edge.y - 4.4, bay.edge.y - 0.4], 'pier')
	m.put('pier', {u: bay.u, v: (v0 + v1) / 2, y: bay.edge.y - 4.4}, Facing.Down, [half * 1.9, 4, 2])
	const railV = bay.out < 0 ? v0 + 0.21 : v1 - 0.21
	m.box({u: bay.u, v: railV}, [half, 0.21], [bay.edge.y, Number.increment(bay.edge.y)], 'parapet')
	m.put('parapet', {u: bay.u, v: railV, y: bay.edge.y}, Facing.Down, [half * 2, 1, 0.42])
	m.mast({u: bay.u + half - 0.65, v: railV - bay.out * 0.4}, bay.edge.y)
}

// A wind-bent tree rooted in a low stone planter on the downhill rim, arching foliage gently over the street.
function planterTree(m: Yard, bay: Bay) {
	parapet(m, bay)
	const v = bay.edge.v + bay.out * 0.72
	m.put('flags', {u: bay.u, v, y: bay.edge.y - 0.1}, Facing.Down, [1.8, 0.65, 1.8])
	m.box({u: bay.u, v}, [0.85, 0.85], [bay.edge.y - 0.4, bay.edge.y + 0.55], 'slab')
	m.put('bent_pine_wood', {u: bay.u, v, y: bay.edge.y - 0.1}, Facing.Down, [4.6, 8.8, 4.6])
	m.box({u: bay.u, v}, [0.35, 0.35], [bay.edge.y + 0.5, bay.edge.y + 3.4], 'column')
}

function mastParapet(m: Yard, bay: Bay) {
	parapet(m, bay)
	m.mast({u: bay.u + bay.width / 2 - 0.9, v: bay.edge.v + bay.out * 1.25}, bay.edge.y)
}

type Piece = (m: Yard, bay: Bay) => void
const BY_MODE: Readonly<Record<RimMode, readonly [Piece, ...Piece[]]>> = {
	battlement: [balcony, mastParapet, lanternParapet, buttress],
	cloister: [
		(m, bay) => {
			m.arcade({u: bay.u, v: bay.edge.v + bay.out * 0.55}, bay.edge.side, bay.edge.y, [-0.5, 0.5])
		},
		lanternParapet,
		planterTree,
		balcony
	],
	market: [
		lanternParapet,
		(m, bay) => {
			parapet(m, bay)
			m.stall({u: bay.u + 0.4, v: bay.edge.v + bay.out * 1.15}, Facing.Down, bay.edge.y - 0.16)
			m.thing(
				'crates',
				{u: bay.u - 2.05, v: bay.edge.v + bay.out * 0.95, y: bay.edge.y - 0.16},
				Facing.Down,
				[1.5, 1.4, 1.1]
			)
		},
		balcony,
		planterTree,
		mastParapet
	],
	promenade: [balcony, lanternParapet, planterTree, parapet, mastParapet]
}

function isWaterEnd(run: Run, edge: Edge, k: number, n: number) {
	return (
		(k === 0 && run.from <= 0.1 && edge.wet === 0) ||
		(k === Number.decrement(n) && run.to >= edge.length - 0.1 && edge.wet === edge.length)
	)
}

function placeBay(
	m: Yard,
	bay: Bay,
	kind: {readonly index: number; readonly nearGate: boolean; readonly water: boolean}
) {
	const kit = BY_MODE[bay.edge.mode]
	if (kind.water || bay.width < 5.6) {
		lanternParapet(m, bay)
	} else if (kind.nearGate && bay.edge.mode === 'battlement' && bay.width <= 7.5) {
		buttress(m, bay)
	} else {
		kit[kind.index % kit.length]?.(m, bay)
	}
}

// One stretch of the rim: open valley framing pieces shaped by the town's architectural character.
function stretch(m: Yard, edge: Edge, run: Run) {
	const long = run.to - run.from
	if (long < 2.4) return
	const n = larger(1, Number.round(long / 6.2, 0))
	const width = long / n
	const kit = BY_MODE[edge.mode]
	const first = Math.floor(m.roll(0, kit.length))
	const step = m.roll() < 0.5 ? 1 : 2
	forRange(0, n, k => {
		const bay = {edge, out: edge.side === Facing.Down ? -1 : 1, u: run.from + (k + 0.5) * width, width}
		const nearGate = (run.gateAt === 'start' && k === 0) || (run.gateAt === 'end' && k === Number.decrement(n))
		placeBay(m, bay, {index: first + k * step, nearGate, water: isWaterEnd(run, edge, k, n)})
	})
}

export function edgeOf(m: Mason, key: readonly [number, number, number], edge: Edge) {
	const yard = new Yard(m.frame, key, m.style)
	stretch(yard, edge, {from: 0, gateAt: edge.gapFrom < edge.length ? 'end' : 'none', to: edge.gapFrom})
	stretch(yard, edge, {from: edge.gapTo, gateAt: edge.gapTo > 0 ? 'start' : 'none', to: edge.length})
	m.take(yard)
}
