// Where a river steps down, people stayed: a fighting floor in the bowl under the fall, a ward climbing beside it and a
// stone bridge over the lip. One survey per realm, read from the land alone.
import {Array, Number, Option, Order, Predicate, pipe} from 'effect'

import {climateAt} from './climate.ts'
import {exactHypot} from './exact.ts'
import {grow, HINGE} from './growth.ts'
import type {Country} from './growth.ts'
import {STOREY} from './house.ts'
import {Facing, Frame, Mason} from './mason.ts'
import type {Stamp} from './mason.ts'
import type {Solid} from './solid.ts'
import {forRange, larger, lerp, smaller, smooth} from './math.ts'
import {EATEN, HEAD, TREAD, streamAt} from './splitwater.ts'
import {grade, rowAt, Site, STREET} from './ward.ts'
import {FIELD, survey} from './watershed.ts'

export const REALM = 640
const MARGIN = 36
const ROWS = 3
const FIRST = 0.55
// In the frame of the fall: v upstream from its foot, u towards the ward.
const WARD = {length: 46, u: 25, v: -41}
export const FLOOR_AT = {r: 16, u: 7, v: -25}
const BRIDGE = {half: 8.4, v: 8}

type Bank = 1 | -1
export type Fall = {
	readonly bank: Bank
	readonly down: {readonly x: number; readonly z: number}
	readonly grade: number
	// How far across the frame the river leaves the bowl.
	readonly leaves: number
	readonly merit: number
	readonly x: number
	readonly z: number
}

export function slopeOf(x: number, z: number, seed: number) {
	const east = survey(x + 2, z, seed)
	const west = survey(x - 2, z, seed)
	const south = survey(x, z + 2, seed)
	const north = survey(x, z - 2, seed)
	return {
		ax: (east.axis - west.axis) / 4,
		az: (south.axis - north.axis) / 4,
		cx: (east.continent - west.continent) / 4,
		cz: (south.continent - north.continent) / 4
	}
}

// Walk downhill to where the middle of the river meets the line on which it steps.
export function settle(x: number, z: number, seed: number) {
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
		return a * b <= 0 ? Option.some(u - 1.5 + (3 * a) / (a - b || 1)) : Option.none()
	})
}

function inside(turned: Turned, i: number, j: number) {
	return Array.every([-30, WARD.u + WARD.length + 18], u =>
		Array.every([-66, 22], v => {
			const x = east(turned, u, v)
			const z = south(turned, u, v)
			return Math.floor(x / REALM) === i && Math.floor(z / REALM) === j && climateAt(x, z, turned.seed).split > 0.6
		})
	)
}

function banks(at: {readonly x: number; readonly z: number}, realm: {readonly i: number; readonly j: number}, seed: number) {
	const g = slopeOf(at.x, at.z, seed)
	const along = exactHypot(g.ax, g.az)
	const grade = exactHypot(g.cx, g.cz)
	const sign = g.az * g.cx - g.ax * g.cz > 0 ? -1 : 1
	const down = {x: (g.az / along) * sign, z: (-g.ax / along) * sign}
	const straight = -(down.x * g.cx + down.z * g.cz) / grade
	if (straight < 0.7 || grade < 0.15) return []
	return Array.getSomes(
		Array.map([1, -1] as const, bank => {
			const turned = frameOf({bank, down, x: at.x, z: at.z}, seed)
			if (!inside(turned, realm.i, realm.j)) return Option.none()
			const leaves = river(turned, -60, seed)
			const above = river(turned, BRIDGE.v, seed)
			if (Option.isNone(leaves) || Option.isNone(above) || Math.abs(above.value) > 4 || leaves.value > 20) return Option.none()
			const dry = Array.every([WARD.u - 1, WARD.u + 22, WARD.u + WARD.length + 4], u =>
				Array.every([WARD.v - 3, WARD.v + 22, 10], v => Math.abs(survey(east(turned, u, v), south(turned, u, v), seed).axis) > 7)
			)
			const central = larger(Math.abs(at.x / REALM - realm.i - 0.5), Math.abs(at.z / REALM - realm.j - 0.5)) * 2
			return dry
				? Option.some<Fall>({bank, down, grade, leaves: leaves.value, merit: grade * straight * (1.4 - central), ...at})
				: Option.none()
		})
	)
}

// The frame's own hand is fixed by which way is uphill; the bank only says which way u is counted.
export function frameOf(fall: Pick<Fall, 'bank' | 'down' | 'x' | 'z'>, seed: number) {
	return {bank: fall.bank, seed, frame: new Frame(fall, {x: -fall.down.x, z: -fall.down.z})}
}
type Turned = ReturnType<typeof frameOf>
export function east(t: Turned, u: number, v: number) {
	return t.frame.east(u * t.bank, v)
}
export function south(t: Turned, u: number, v: number) {
	return t.frame.south(u * t.bank, v)
}

const byMerit = Order.mapInput(Number.Order, (fall: Fall) => -fall.merit)
export function surveyFalls(i: number, j: number, seed: number) {
	const room = REALM - 2 * MARGIN
	const n = Math.floor(room / 24)
	return pipe(
		Array.range(0, n * n - 1),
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

export type Arena = {
	readonly anchors: readonly {readonly u: number; readonly v: number}[]
	readonly at: {readonly x: number; readonly y: number; readonly z: number}
	readonly radius: number
}

function countryOf(turned: Turned, realm: {readonly i: number; readonly j: number}, seed: number, bed: Country['bed']): Country {
	return {
		bed,
		dry: (x, z) => {
			const u = turned.frame.along(x, z) * turned.bank
			const v = turned.frame.up(x, z)
			// The bowl, its fall and the ground before the bridge stay open.
			const open = u > -22 && u < WARD.u && v > -60 && v < 24
			return !open && Math.abs(survey(x, z, seed).axis) > 8 && climateAt(x, z, seed).split > 0.5
		},
		rises: (x, z) => {
			const g = slopeOf(x, z, seed)
			const grade = larger(1e-6, exactHypot(g.cx, g.cz))
			return {x: g.cx / grade, z: g.cz / grade}
		},
		within: (x, z) => Math.floor(x / REALM) === realm.i && Math.floor(z / REALM) === realm.j
	}
}

export function quarter(i: number, j: number, seed: number, bed: Country['bed']) {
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
		uphill: {x: -fall.down.x, z: -fall.down.z},
		y: base
	})
	const works = new Mason(turned.frame, [i, j, seed + 6000])
	const top = base + ROWS * STOREY
	bridge(works, top)
	const anchors = Array.map(
		[
			{u: -7.5, v: -11.5},
			{u: 12, v: -9}
		],
		at => pillar(works, fall.bank, at, low)
	)
	return {
		arena: {
			anchors,
			at: {x: east(turned, FLOOR_AT.u, FLOOR_AT.v), y: low + 0.4, z: south(turned, FLOOR_AT.u, FLOOR_AT.v)},
			radius: 12
		} satisfies Arena,
		fall,
		low,
		top,
		turned,
		wards: grow(homes, countryOf(turned, {i, j}, seed, bed), seed + 5000, 7),
		works
	}
}
export type Quarter = NonNullable<ReturnType<typeof quarter>>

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
			m.put('parapet', {u: -BRIDGE.half + (k + 0.5) * 2.8, v, y: top}, side < 0 ? Facing.Down : Facing.Up, [2.8, 0.8, 0.3])
		)
		m.solid({u0: -BRIDGE.half, u1: BRIDGE.half, v0: v - 0.15, v1: v + 0.15, y0: top, y1: top + 0.8}, 'parapet')
	}
	for (const u of [-BRIDGE.half, 0, BRIDGE.half]) {
		m.put('pier', {u, v: BRIDGE.v, y: top - 5}, Facing.Down, [1.7, 4.2, 3.2])
		m.solid({u0: u - 0.85, u1: u + 0.85, v0: BRIDGE.v - 1.6, v1: BRIDGE.v + 1.6, y0: top - 5, y1: top - 0.7}, 'pier')
	}
}

// Stumps of the watercourse that once crossed the bowl.
function pillar(m: Mason, bank: Bank, at: {readonly u: number; readonly v: number}, low: number) {
	const u = at.u * bank
	forRange(0, 2, k => m.put('pier', {u, v: at.v, y: low - 1.4 + k * 4.2}, Facing.Down, [2.2, 4.2, 3.2]))
	m.solid({u0: u - 1.1, u1: u + 1.1, v0: at.v - 1.6, v1: at.v + 1.6, y0: low - 1.4, y1: low + 7}, 'pier')
	return {u, v: at.v}
}

// What one field holds of a town: every solid that reaches in, each drawn part once.
type Built = {readonly solids: readonly Solid[]; readonly stamps: readonly Stamp[]}
export function holding(q: Quarter, i: number, j: number) {
	const x = i * FIELD
	const z = j * FIELD
	const near = Array.filter(q.wards, site => site.beyond(x + FIELD / 2, z + FIELD / 2) < FIELD * 0.75 + 5)
	const built: readonly Built[] = [q.works, ...Array.map(near, site => site.ward)]
	return {
		solids: Array.flatMap(built, one =>
			Array.filter(one.solids, s => s.x1 >= x && s.x0 < x + FIELD && s.z1 >= z && s.z0 < z + FIELD)
		),
		stamps: Array.flatMap(built, one =>
			Array.filter(one.stamps, s => Math.floor(s.at[0] / FIELD) === i && Math.floor(s.at[2] / FIELD) === j)
		)
	}
}

type Ground = {bed: number; fall: number; grove: number; water: number}
// Shape the land to the plan. Everything fades out before the realm ends.
export function shape(q: Quarter, x: number, z: number, node: Ground, axis: number) {
	const u = q.turned.frame.along(x, z) * q.fall.bank
	const v = q.turned.frame.up(x, z)
	brow(q, u, v, node)
	bowl(q, u, v, node, axis)
	grade(q.wards, x, z, node)
	path(q, u, v, node)
}

// The shelf above the fall lies open between the bridge and the top street: no table of rock stands on it.
function brow(q: Quarter, u: number, v: number, node: Ground) {
	const share = smooth(v, -34, -22) * (1 - smooth(v, 16, 30)) * smooth(u, -30, -16) * (1 - smooth(u, 40, 60))
	node.bed = lerp(node.bed, smaller(node.bed, q.top + 0.3), share)
}

function bowl(q: Quarter, u: number, v: number, node: Ground, axis: number) {
	const window = smooth(v, -62, -40) * (1 - smooth(v, -4, 9)) * (1 - smooth(Math.abs(u), 26, 40))
	if (window <= 0 || v > 3) return
	const low = q.low
	const floor = low + 0.4
	// The river keeps to the far side of the floor.
	const past = lerp(q.fall.leaves, -11, smooth(v, -58, -36))
	const turn = past * (1 - smooth(v, -18, -6))
	const middle = lerp(Math.abs(axis), Math.abs(u - turn), smooth(v, -60, -50))
	const ford = smooth(v, -31, -27) * (1 - smooth(v, -22, -18))
	const pool = 1 - smooth(exactHypot((u - 0) * 0.8, v + 6), 3.5, 8)
	const depth = 0.7 - 0.5 * ford + 2.1 * pool
	const reach = 3.6 + 3.4 * pool
	const channel = low - depth + smooth(middle, reach * 0.5, reach + 1.2) * (depth + 0.4)
	// The floor runs on to the foot of the ward's wall.
	const disc = smooth(exactHypot(u - FLOOR_AT.u, v - FLOOR_AT.v), FLOOR_AT.r, FLOOR_AT.r + 7)
	const yard = larger(larger(6 - u, v + 9), WARD.v - v) / 5
	const ground = lerp(smaller(channel, floor), larger(channel, node.bed), smaller(disc, smooth(yard, 0, 1)))
	const settled = v < -3 ? smooth(v, -4, -7) : 0
	node.bed = lerp(node.bed, ground, window * (v < -7 ? 1 : settled))
	if (v < -2) node.water = lerp(node.water, low, window)
}

// Dry shoulders for the bridge, level with the street that leads to it.
function path(q: Quarter, u: number, v: number, node: Ground) {
	const across = Math.abs(v - BRIDGE.v)
	if (across > 7 || u < -22 || u > WARD.u + 2) return
	const wet = 1 - smooth(Math.abs(u), 5.6, 7.4)
	const lie = q.top - 0.05
	const share = (1 - smooth(across, 2, 7)) * (1 - wet) * smooth(u, -22, -14)
	node.bed = lerp(node.bed, lie, share)
}

// Ground the town keeps for itself, the slopes between two wards included.
export function covers(q: Quarter, x: number, z: number, margin: number) {
	const u = q.turned.frame.along(x, z) * q.fall.bank
	const v = q.turned.frame.up(x, z)
	const [near = Infinity, next = Infinity] = Array.sort(
		Array.map(q.wards, site => site.beyond(x, z)),
		Order.Number
	)
	return (
		near < margin ||
		near + next < HINGE * 2 + margin ||
		exactHypot(u - FLOOR_AT.u, v - FLOOR_AT.v) < FLOOR_AT.r + margin ||
		(Math.abs(v - BRIDGE.v) < 3 + margin && u > -16 && u < WARD.u) ||
		(Math.abs(u) < 9 + margin && v > -16 && v < 12)
	)
}
