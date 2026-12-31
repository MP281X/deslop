// Where a river steps down, people stayed: a fighting floor in the bowl under the fall, a ward climbing beside it and a
// stone bridge over the lip.
import {Array, Number, Option, Order, Predicate, Schema, pipe} from 'effect'

import {climateAt} from './climate.ts'
import {exactHypot} from './exact.ts'
import {STOREY} from './house.ts'
import {gripOn} from './land.ts'
import type {IronRing} from './land.ts'
import {Facing, Frame, Mason} from './mason.ts'
import {forRange, larger, lerp, smaller, smooth} from './math.ts'
import type {Solid} from './solid.ts'
import {EATEN, TREAD, streamAt} from './splitwater.ts'
import {noise, REALM, survey} from './survey.ts'
import {Vec} from './vector.ts'
import {Site} from './ward.ts'
import type {Watershed} from './watershed.ts'

const MARGIN = 36
const ROWS = 3
// How far above the water the first street lies.
const FIRST = 0.55
// In the frame of the fall: v upstream from its foot, u towards the ward.
const WARD = {length: 46, u: 25, v: -41}
const BRIDGE = {half: 8.4, v: 8}
const FLOOR_AT = {r: 17.5, u: 7, v: -25}
// Metres from the middle of a stump to where the rope lets go.
const FOOT = 4.8

export type Bank = typeof Bank.Type
export const Bank = Schema.Literals([1, -1])
export type Anchor = {
	readonly bank: Bank
	readonly down: {readonly x: number; readonly z: number}
	readonly x: number
	readonly z: number
}
type Fall = Anchor & {
	readonly grade: number
	// How far across the frame the river leaves the bowl.
	readonly leaves: number
	readonly merit: number
}
export type Turned = {readonly bank: Bank; readonly frame: Frame; readonly seed: number}

export function slopeOf(x: number, z: number, seed: number) {
	const ahead = survey(x + 2, z, seed)
	const behind = survey(x - 2, z, seed)
	const above = survey(x, z + 2, seed)
	const below = survey(x, z - 2, seed)
	return {
		ax: (ahead.axis - behind.axis) / 4,
		az: (above.axis - below.axis) / 4,
		cx: (ahead.continent - behind.continent) / 4,
		cz: (above.continent - below.continent) / 4
	}
}

// The frame's own hand is fixed by which way is uphill; the bank only says which way u is counted.
export function frameOf(fall: Anchor, seed: number) {
	return {bank: fall.bank, frame: new Frame(fall, {x: -fall.down.x, z: -fall.down.z}), seed} satisfies Turned
}
export function east(t: Turned, u: number, v: number) {
	return t.frame.east(u * t.bank, v)
}
export function south(t: Turned, u: number, v: number) {
	return t.frame.south(u * t.bank, v)
}

// Walk downhill to where the middle of the river meets the line on which it steps.
function settle(x: number, z: number, seed: number) {
	const at = {x, z}
	const step = (Math.floor((survey(x, z, seed).continent - EATEN) / TREAD) + 0.5) * TREAD + EATEN
	if (step < 0) return undefined
	forRange(0, 7, () => {
		const here = survey(at.x, at.z, seed)
		const g = slopeOf(at.x, at.z, seed)
		const d = g.ax * g.cz - g.az * g.cx
		if (Math.abs(d) < 1e-3) return
		const f = step - here.continent
		const dx = (-here.axis * g.cz - f * g.az) / d
		const dz = (g.ax * f + g.cx * here.axis) / d
		const share = smaller(1, 12 / larger(1e-6, exactHypot(dx, dz)))
		at.x += dx * share
		at.z += dz * share
	})
	return Math.abs(survey(at.x, at.z, seed).axis) < 0.05 ? at : undefined
}

// Where the river runs, as metres across the frame, at one distance from the fall.
function river(turned: Turned, v: number, seed: number) {
	return Array.findFirst(Array.range(0, 24), k => {
		const u = (k % 2 === 0 ? 1 : -1) * Math.ceil(k / 2) * 3
		const a = survey(east(turned, u - 1.5, v), south(turned, u - 1.5, v), seed).axis
		const b = survey(east(turned, u + 1.5, v), south(turned, u + 1.5, v), seed).axis
		const drop = a - b === 0 ? 1 : a - b
		return a * b <= 0 ? Option.some(u - 1.5 + (3 * a) / drop) : Option.none()
	})
}

type Slope = {readonly grade: number; readonly straight: number}
type Realm = {readonly i: number; readonly j: number}
// The fall as seen from one bank, where the whole ward keeps inside the realm on dry ground.
function bankFall(anchor: Anchor, slope: Slope, realm: Realm, seed: number) {
	const turned = frameOf(anchor, seed)
	if (
		!Array.every([-30, WARD.u + WARD.length + 18], u =>
			Array.every([-66, 22], v => {
				const x = east(turned, u, v)
				const z = south(turned, u, v)
				return (
					Math.floor(x / REALM) === realm.i && Math.floor(z / REALM) === realm.j && climateAt(x, z, seed).split > 0.6
				)
			})
		)
	) {
		return Option.none()
	}
	return pipe(
		Option.all({above: river(turned, BRIDGE.v, seed), leaves: river(turned, -60, seed)}),
		Option.filter(
			at =>
				Math.abs(at.above) <= 4 &&
				at.leaves <= 20 &&
				Array.every([Number.decrement(WARD.u), WARD.u + 22, WARD.u + WARD.length + 4], u =>
					Array.every(
						[WARD.v - 3, WARD.v + 22, 10],
						v => Math.abs(survey(east(turned, u, v), south(turned, u, v), seed).axis) > 7
					)
				)
		),
		Option.map(at => {
			const central = larger(Math.abs(anchor.x / REALM - realm.i - 0.5), Math.abs(anchor.z / REALM - realm.j - 0.5)) * 2
			return {
				...anchor,
				grade: slope.grade,
				leaves: at.leaves,
				merit: slope.grade * slope.straight * (1.4 - central)
			} satisfies Fall
		})
	)
}

function banks(at: {readonly x: number; readonly z: number}, realm: Realm, seed: number) {
	const g = slopeOf(at.x, at.z, seed)
	const along = exactHypot(g.ax, g.az)
	const grade = exactHypot(g.cx, g.cz)
	const sign = g.az * g.cx - g.ax * g.cz > 0 ? -1 : 1
	const down = {x: (g.az / along) * sign, z: (-g.ax / along) * sign}
	const straight = -(down.x * g.cx + down.z * g.cz) / grade
	if (straight < 0.7 || grade < 0.15) return []
	return Array.getSomes(
		Array.map(Bank.literals, bank => bankFall({bank, down, x: at.x, z: at.z}, {grade, straight}, realm, seed))
	)
}

const byMerit = Order.mapInput(Number.Order, (fall: Fall) => -fall.merit)
export function surveyFalls(i: number, j: number, seed: number) {
	const room = REALM - 2 * MARGIN
	const n = Math.floor(room / 24)
	return pipe(
		Array.range(0, Number.decrement(n * n)),
		Array.flatMap(k => {
			const x = i * REALM + MARGIN + (k % n) * 24 + 12
			const z = j * REALM + MARGIN + Math.floor(k / n) * 24 + 12
			if (larger(Math.abs(x), Math.abs(z)) < 170) return []
			if (climateAt(x, z, seed).split < 0.8 || Math.abs(survey(x, z, seed).axis) > 22) return []
			const at = settle(x, z, seed)
			if (Predicate.isUndefined(at) || larger(Math.abs(at.x - x), Math.abs(at.z - z)) > 24) return []
			return banks(at, {i, j}, seed)
		}),
		Array.sort(byMerit)
	)
}

// A place in the frame of the fall.
function within(falls: Falls, x: number, z: number) {
	return {u: falls.turned.frame.along(x, z) * falls.fall.bank, v: falls.turned.frame.up(x, z)}
}

// The bowl, its fall and the ground before the bridge stay open.
export function clearing(falls: Falls, x: number, z: number) {
	const at = within(falls, x, z)
	return at.u > -22 && at.u < WARD.u && at.v > -60 && at.v < 24
}

function bridge(m: Mason, top: number) {
	forRange(0, 2, k => {
		const u0 = -BRIDGE.half + k * BRIDGE.half
		m.put('span', {u: u0 + BRIDGE.half / 2, v: BRIDGE.v, y: top - 4.2}, Facing.Down, [BRIDGE.half, 4.2, 3.2])
		// Only the crown of the arch and the deck stop a body; below it the way is open.
		m.solid({u0, u1: u0 + BRIDGE.half, v0: BRIDGE.v - 1.6, v1: BRIDGE.v + 1.6, y0: top - 0.7, y1: top}, 'span')
	})
	for (const side of [-1, 1]) {
		const v = BRIDGE.v + side * 1.45
		forRange(0, 6, k =>
			m.put(
				'parapet',
				{u: -BRIDGE.half + (k + 0.5) * 2.8, v, y: top},
				side < 0 ? Facing.Down : Facing.Up,
				[2.8, 0.8, 0.3]
			)
		)
		m.solid({u0: -BRIDGE.half, u1: BRIDGE.half, v0: v - 0.15, v1: v + 0.15, y0: top, y1: top + 0.8}, 'parapet')
	}
	for (const u of [-BRIDGE.half, 0, BRIDGE.half]) {
		m.put('pier', {u, v: BRIDGE.v, y: top - 5}, Facing.Down, [1.7, 4.2, 3.2])
		m.solid({u0: u - 0.85, u1: u + 0.85, v0: BRIDGE.v - 1.6, v1: BRIDGE.v + 1.6, y0: top - 5, y1: top - 0.7}, 'pier')
	}
}

// The best fall of a realm, if it has one, and the ward that climbs beside it.
export function settleFalls(i: number, j: number, seed: number) {
	const fall = surveyFalls(i, j, seed)[0]
	if (Predicate.isUndefined(fall)) return undefined
	const turned = frameOf(fall, seed)
	const here = survey(fall.x + fall.down.x * 12, fall.z + fall.down.z * 12, seed)
	const low = streamAt(here.continent, fall.grade)
	const base = low + FIRST
	// The ward's own frame starts at its lower corner in the world's hand.
	const corner = fall.bank === 1 ? WARD.u : WARD.u + WARD.length
	const homes = new Site({
		at: {x: east(turned, corner, WARD.v), z: south(turned, corner, WARD.v)},
		key: [i, j, seed + 5000],
		landmark: true,
		length: WARD.length,
		rise: 1,
		river: fall.bank === 1 ? 0 : 1,
		rows: ROWS,
		style: 'split',
		uphill: {x: -fall.down.x, z: -fall.down.z},
		y: base
	})
	const works = new Mason(turned.frame, [i, j, seed + 6000])
	const top = base + ROWS * STOREY
	bridge(works, top)
	return {
		arena: {
			anchors: Array.map(
				[
					{u: -7.5, v: -11.5},
					{u: 12, v: -9}
				],
				// Stumps of the watercourse that once crossed the bowl.
				at => {
					const u = at.u * fall.bank
					works.put('stump', {u, v: at.v, y: low - 1.4}, Facing.Down, [2.6, 9.4, 3.2])
					works.solid(
						{u0: u - 1.15, u1: u + 1.15, v0: at.v - 1.45, v1: at.v + 1.45, y0: low - 1.4, y1: low + 6.4},
						'stump'
					)
					works.solid({u0: u - 1.3, u1: u + 1.3, v0: at.v - 1.6, v1: at.v + 1.6, y0: low + 6.4, y1: low + 7.7}, 'stump')
					return {u, v: at.v}
				}
			),
			at: {x: east(turned, FLOOR_AT.u, FLOOR_AT.v), y: low + 0.4, z: south(turned, FLOOR_AT.u, FLOOR_AT.v)},
			radius: FLOOR_AT.r
		},
		fall,
		homes,
		low,
		top,
		turned,
		works
	}
}
export type Falls = NonNullable<ReturnType<typeof settleFalls>>

// The hook on each stump of the bowl that stands among these walls: whoever throws there lands at its foot, still on the
// floor with the Sentinel and with the view back over it clear.
export function mooringsOf(falls: Falls, walls: readonly Solid[], land: Watershed) {
	return Array.flatMap(falls.arena.anchors, one => {
		const x = falls.turned.frame.east(one.u, one.v)
		const z = falls.turned.frame.south(one.u, one.v)
		return pipe(
			walls,
			Array.filter(wall => wall.name === 'stump' && wall.covers(x, z)),
			Array.sortWith(wall => -wall.y1, Number.Order),
			Array.take(1),
			Array.map(wall => {
				const out = new Vec(falls.arena.at.x - x, 0, falls.arena.at.z - z).unit()
				const to = new Vec(x, 0, z).add(out, FOOT)
				to.y = land.read(to.x, to.z, 'bed')
				return {at: gripOn(wall, out), out, to} satisfies IronRing
			})
		)
	})
}

export type Ground = {readonly bed: number; readonly water: number}
// Takes the ground as it lay before, and how far it is from the middle of the river.
function bowl(q: Falls, u: number, v: number, ground: Ground & {readonly axis: number}) {
	const window = smooth(v, -62, -40) * (1 - smooth(v, -4, 9)) * (1 - smooth(Math.abs(u), 26, 40))
	if (window <= 0 || v > 3) return {bed: ground.bed, water: ground.water}
	const floor = q.low + 0.4
	// The river keeps to the far side of the floor.
	const turn = lerp(q.fall.leaves, -11, smooth(v, -58, -36)) * (1 - smooth(v, -18, -6))
	const middle = lerp(Math.abs(ground.axis), Math.abs(u - turn), smooth(v, -60, -50))
	const ford = smooth(v, -31, -27) * (1 - smooth(v, -22, -18))
	const pool = 1 - smooth(exactHypot(u * 0.8, v + 6), 3.5, 8)
	const depth = 0.7 - 0.5 * ford + 2.1 * pool
	const reach = 3.6 + 3.4 * pool
	const channel = q.low - depth + smooth(middle, reach * 0.5, reach + 1.2) * (depth + 0.4)
	// The floor runs on to the foot of the ward's wall.
	const disc = smooth(exactHypot(u - FLOOR_AT.u, v - FLOOR_AT.v), FLOOR_AT.r, FLOOR_AT.r + 7)
	const yard = larger(larger(6 - u, v + 9), WARD.v - v) / 5
	const cut = lerp(smaller(channel, floor), larger(channel, ground.bed), smaller(disc, smooth(yard, 0, 1)))
	const settled = v < -3 ? smooth(v, -4, -7) : 0
	return {
		bed: lerp(ground.bed, cut, window * (v < -7 ? 1 : settled)),
		water: v < -2 ? lerp(ground.water, q.low, window) : ground.water
	}
}

export function carve(q: Falls, x: number, z: number, ground: Ground & {readonly axis: number}) {
	const at = within(q, x, z)
	// The shelf above the fall lies open between the bridge and the top street: no table of rock stands on it.
	const shelf =
		smooth(at.v, -34, -22) * (1 - smooth(at.v, 16, 30)) * smooth(at.u, -30, -16) * (1 - smooth(at.u, 40, 60))
	const bed = lerp(ground.bed, smaller(ground.bed, q.top + 0.3), shelf)
	const shaped = bowl(q, at.u, at.v, {axis: ground.axis, bed, water: ground.water})
	// The river spreads out before it goes over: a broad sheet, torn at its edges.
	const ragged = Math.abs(at.u) + 1.3 * noise(x, z, 3.1, q.turned.seed + 77)
	const lip = (1 - smooth(ragged, 5.2, 6.8)) * smooth(at.v, -4, -2) * (1 - smooth(at.v, 6, 16))
	return {bed: lerp(shaped.bed, smaller(shaped.bed, shaped.water - 0.5), lip), water: shaped.water}
}

// Dry shoulders for the bridge, level with the street that leads to it.
export function path(q: Falls, x: number, z: number, ground: Ground) {
	const at = within(q, x, z)
	const across = Math.abs(at.v - BRIDGE.v)
	if (across > 7 || at.u < -22 || at.u > WARD.u + 2) return ground
	const wet = 1 - smooth(Math.abs(at.u), 5.6, 7.4)
	const lie = q.top - 0.05
	const share = (1 - smooth(across, 2, 7)) * (1 - wet) * smooth(at.u, -22, -14)
	return {bed: lerp(ground.bed, lie, share), water: ground.water}
}

// Metres outside the bowl, the bridge and the river between them.
export function outsideFalls(q: Falls, x: number, z: number) {
	const at = within(q, x, z)
	const pit = exactHypot(at.u - FLOOR_AT.u, at.v - FLOOR_AT.v) - FLOOR_AT.r
	const crossing = larger(Math.abs(at.v - BRIDGE.v) - 3, larger(-16 - at.u, at.u - WARD.u))
	const plunge = larger(Math.abs(at.u) - 9, larger(-16 - at.v, at.v - 12))
	return smaller(pit, smaller(crossing, plunge))
}
