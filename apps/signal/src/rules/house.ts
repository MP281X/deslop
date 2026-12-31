// A building is cut from its section: storeys, stairs and the ways through first, then the walls that leave them open.
import {Array, Number} from 'effect'

import type {Block, Mason, PartName} from './mason.ts'
import {Facing} from './mason.ts'
import {forRange, larger, smaller} from './math.ts'
import {furnish, partition} from './rooms.ts'
import type {Rect, Room, Side as RoomSide, Trade, Use} from './rooms.ts'

export const STOREY = 3.4
export const FLOOR = 0.34
const WALL = 0.5
const BAY = 2.8
const STAIR = 1.6
const TREAD = 0.28
export const RISE = STOREY / 20
const FLIGHT = 20 * TREAD
export const DOOR = {high: 2.6, wide: 1.7}
const ARCADE = {high: 2.9, wide: 2.2}

export type Top = 'broken' | 'crown' | 'flat' | 'gable' | 'hip' | 'long'
export type House = {
	// The bay of the street door, counted along the front.
	readonly door: number
	readonly depth: number
	// Which storey opens onto the street above or behind, -1 for none.
	readonly exit: number
	readonly storeys: number
	readonly top: Top
	readonly trade: Trade
	readonly u: number
	readonly v: number
	readonly width: number
	// On which hand the first stairs climb.
	readonly side: 0 | 1
	readonly y: number
}

type Side = {
	readonly bays: number
	readonly facing: Facing
	readonly length: number
	readonly place: (along: number, depth: number) => {readonly u: number; readonly v: number}
}

function sides(h: House): readonly [Side, Side, Side, Side] {
	const across = larger(2, Number.round(h.width / BAY, 0))
	const deep = larger(2, Number.round(h.depth / BAY, 0))
	return [
		{bays: across, facing: Facing.Down, length: h.width, place: (a, d) => ({u: h.u + a, v: h.v + d})},
		{bays: across, facing: Facing.Up, length: h.width, place: (a, d) => ({u: h.u + a, v: h.v + h.depth - d})},
		{bays: deep, facing: Facing.Back, length: h.depth, place: (a, d) => ({u: h.u + d, v: h.v + a})},
		{bays: deep, facing: Facing.On, length: h.depth, place: (a, d) => ({u: h.u + h.width - d, v: h.v + a})}
	]
}

function span(side: Side, from: number, to: number, low: number, high: number): Block {
	const a = side.place(from, 0)
	const b = side.place(to, WALL)
	return {
		u0: Math.min(a.u, b.u),
		u1: Math.max(a.u, b.u),
		v0: Math.min(a.v, b.v),
		v1: Math.max(a.v, b.v),
		y0: low,
		y1: high
	}
}

function openingOf(part: PartName) {
	if (part === 'door') return DOOR
	return part === 'arcade' ? ARCADE : {high: 0, wide: 0}
}

// Solid bays run together into one wall; an opening leaves its jambs and lintel.
function wall(m: Mason, side: Side, y: number, bay: (k: number) => PartName) {
	const width = side.length / side.bays
	const run = {from: 0}
	forRange(0, side.bays, k => {
		const part = bay(k)
		const at = side.place((k + 0.5) * width, WALL / 2)
		m.put(part, {...at, y}, side.facing, [width, STOREY, WALL])
		const open = openingOf(part)
		if (open.wide === 0) return
		const mid = (k + 0.5) * width
		const half = (open.wide * width) / BAY / 2
		m.solid(span(side, run.from, mid - half, y, y + STOREY), 'wall')
		m.solid(span(side, mid - half, mid + half, y + open.high, y + STOREY), 'wall')
		run.from = mid + half
	})
	m.solid(span(side, run.from, side.length, y, y + STOREY), 'wall')
}

const PLAIN: readonly [PartName, ...PartName[]] = ['wall_a', 'wall_a', 'wall_b']
const LIGHT: readonly [PartName, ...PartName[]] = ['window_a', 'window_a', 'window_b']

type Look = {readonly exposed: (facing: Facing, storey: number) => boolean; readonly loft: number}

function bayOf(m: Mason, h: House, look: Look, side: Side, storey: number, k: number): PartName {
	if (side.facing === Facing.Down && storey === 0 && k === h.door) return h.trade === 'store' || h.trade === 'tavern' ? 'arcade' : 'door'
	if (side.facing === Facing.Up && storey === h.exit && k === exitBay(h, side.bays)) return 'door'
	if (!look.exposed(side.facing, storey)) return 'wall_a'
	const lit = (k + storey) % 2 === 0 || m.roll() < 0.35
	if (storey >= look.loft) return lit ? 'loft_a' : 'loft_b'
	return lit ? m.pick(LIGHT) : m.pick(PLAIN)
}

// The stairs arrive on one hand; the door above lies on the other, so nobody steps off the last tread into a wall.
function exitBay(h: House, bays: number) {
	return handAt(h, larger(0, h.exit - 1)) === 0 ? Number.decrement(bays) : 0
}
function handAt(h: House, storey: number) {
	return (h.side + storey) % 2
}

type Well = {readonly u0: number; readonly u1: number; readonly v0: number; readonly v1: number}
function stairs(m: Mason, h: House, storey: number): Well {
	const hand = handAt(h, storey)
	const up = storey % 2 === 0
	const u0 = hand === 0 ? h.u + WALL : h.u + h.width - WALL - STAIR
	const slack = h.depth - 2 * WALL - FLIGHT
	const y = h.y + storey * STOREY
	// Room to turn at the foot, and a landing at the head.
	const v0 = h.v + WALL + slack / 2
	forRange(0, 20, k => {
		const low = up ? v0 + k * TREAD : v0 + (19 - k) * TREAD
		m.solid({u0, u1: u0 + STAIR, v0: low, v1: low + TREAD, y0: y, y1: y + Number.increment(k) * RISE}, 'steps')
	})
	for (const half of [0, 1]) {
		const near = up ? v0 + half * 10 * TREAD : v0 + (1 - half) * 10 * TREAD
		m.put('steps', {u: u0 + STAIR / 2, v: near + 5 * TREAD, y: y + half * 10 * RISE}, up ? Facing.Down : Facing.Up, [
			STAIR,
			10 * RISE,
			10 * TREAD
		])
	}
	// Headroom: the floor above opens over every tread that comes within 2.2 m of it.
	const shut = 5 * TREAD
	return up ? {u0, u1: u0 + STAIR, v0: v0 + shut, v1: v0 + FLIGHT} : {u0, u1: u0 + STAIR, v0, v1: v0 + FLIGHT - shut}
}

function floor(m: Mason, h: House, y: number, well: readonly Well[]) {
	const inner = {u0: h.u + WALL, u1: h.u + h.width - WALL, v0: h.v + WALL, v1: h.v + h.depth - WALL}
	const level = {y0: y - FLOOR, y1: y}
	const hole = well[0]
	if (!hole) {
		m.deck({...inner, ...level})
		return
	}
	const left = hole.u0 - inner.u0 > 0.1
	m.deck({...inner, ...level, ...(left ? {u1: hole.u0} : {u0: hole.u1})})
	const strip = {...level, u0: hole.u0, u1: hole.u1}
	m.deck({...strip, v0: inner.v0, v1: hole.v0})
	m.deck({...strip, v0: hole.v1, v1: inner.v1})
	// A rail along the open side; the stairs arrive at one end and nothing bars it.
	const u = left ? hole.u0 : hole.u1
	m.solid({...hole, u0: u - 0.07, u1: u + 0.07, y0: y, y1: y + 1.05}, 'rail', false)
	m.put('rail', {u, v: (hole.v0 + hole.v1) / 2, y}, Facing.Back, [hole.v1 - hole.v0, 1.05, 0.14])
}

function parapets(m: Mason, h: House, y: number, open: (facing: Facing) => boolean) {
	for (const side of sides(h)) {
		if (open(side.facing)) continue
		const width = side.length / side.bays
		m.solid(span(side, 0, side.length, y, Number.increment(y)), 'parapet')
		forRange(0, side.bays, k => {
			const at = side.place((k + 0.5) * width, 0.25)
			m.put('parapet', {...at, y}, side.facing, [width, 1, 0.42])
		})
	}
}

// Four courses of a pitched roof take a foot like broad steps; the drawn slope runs through their edges.
function pitched(m: Mason, h: House, y: number, along: boolean) {
	const run = (along ? h.depth : h.width) / 2
	const length = along ? h.width : h.depth
	const high = run * 0.92
	const eave = 0.35
	const bays = larger(2, Number.round(length / BAY, 0))
	const width = length / bays
	const broken = h.top === 'broken' ? Math.floor(m.roll(0, bays)) : -1
	forRange(0, bays * 2, k => {
		const back = k % 2 === 1
		const s = (Math.floor(k / 2) + 0.5) * width
		const across = (run + eave) / 2 - eave
		const a = back ? 2 * run - across : across
		const size = [width, high * (1 + eave / run), run + eave] as const
		const at = along ? {u: h.u + s, v: h.v + a} : {u: h.u + a, v: h.v + s}
		const lengthways = back ? Facing.Up : Facing.Down
		const crossways = back ? Facing.On : Facing.Back
		m.put(
			Math.floor(k / 2) === broken && !back ? 'roof_broken' : 'roof',
			{...at, y: y - (high * eave) / run},
			along ? lengthways : crossways,
			size
		)
	})
	for (const end of [0, 1]) {
		const s = end === 0 ? WALL / 2 : length - WALL / 2
		const lengthways = end === 0 ? Facing.Back : Facing.On
		const crossways = end === 0 ? Facing.Down : Facing.Up
		m.put('gable', {...(along ? {u: h.u + s, v: h.v + run} : {u: h.u + run, v: h.v + s}), y}, along ? lengthways : crossways, [
			2 * run,
			high,
			WALL
		])
	}
	forRange(0, 4, k => {
		const inset = (run * (k + 0.5)) / 4
		const low = y + (high * k) / 4
		const block = along
			? {u0: h.u, u1: h.u + length, v0: h.v + inset, v1: h.v + 2 * run - inset}
			: {u0: h.u + inset, u1: h.u + 2 * run - inset, v0: h.v, v1: h.v + length}
		m.solid({...block, y0: low, y1: low + high / 4}, 'roof')
	})
}

function pyramid(m: Mason, h: House, y: number) {
	const high = larger(h.width, h.depth) * 0.86
	m.put('hip', {u: h.u + h.width / 2, v: h.v + h.depth / 2, y}, Facing.Down, [h.width + 0.7, high, h.depth + 0.7])
	forRange(0, 4, k => {
		const a = (h.width * (k + 0.5)) / 8
		const b = (h.depth * (k + 0.5)) / 8
		const block = {u0: h.u + a, u1: h.u + h.width - a, v0: h.v + b, v1: h.v + h.depth - b}
		m.solid({...block, y0: y + (high * k) / 4, y1: y + (high * Number.increment(k)) / 4}, 'roof')
	})
}

const CROWN = {floor: 0.4, high: 7.5, pier: 1.1}
function lantern(m: Mason, h: House, y: number, well: Well) {
	const size = [h.width + 0.3, CROWN.high, h.depth + 0.3] as const
	m.put('crown', {u: h.u + h.width / 2, v: h.v + h.depth / 2, y: y - CROWN.floor}, Facing.Down, size)
	for (const u of [h.u, h.u + h.width - CROWN.pier]) {
		for (const v of [h.v, h.v + h.depth - CROWN.pier]) {
			m.solid({u0: u, u1: u + CROWN.pier, v0: v, v1: v + CROWN.pier, y0: y, y1: y + 3.2}, 'crown')
		}
	}
	m.solid({u0: h.u, u1: h.u + h.width, v0: h.v, v1: h.v + h.depth, y0: y + 3.2, y1: y + 7}, 'crown', false)
	return well
}

const LANE = 1.45
const BEHIND: Readonly<Record<Trade, Use>> = {
	bakery: 'cellar',
	chapel: 'study',
	forge: 'cellar',
	home: 'bedroom',
	mill: 'cellar',
	store: 'cellar',
	tavern: 'cellar',
	weaver: 'home'
}
const ABOVE: readonly [Use, ...Use[]] = ['bedroom', 'study', 'bedroom', 'home', 'weaver']

// Before every opening the floor stays clear.
function thresholds(h: House, storey: number): readonly Rect[] {
	const [front, back] = sides(h)
	function before(side: Side, bay: number): Rect {
		const middle = ((bay + 0.5) * side.length) / side.bays
		const a = side.place(middle - 1.15, WALL)
		const b = side.place(middle + 1.15, WALL + 1.7)
		return {u0: smaller(a.u, b.u), u1: larger(a.u, b.u), v0: smaller(a.v, b.v), v1: larger(a.v, b.v)}
	}
	return [
		...(storey === 0 ? [before(front, h.door)] : []),
		...(storey === h.exit ? [before(back, exitBay(h, back.bays))] : [])
	]
}

// Stairs and a lane beside them take one hand; what is left across from them is lived in, in two rooms where it is wide.
function rooms(m: Mason, h: House, storey: number, climbs: boolean, exposed: Look['exposed']) {
	const hand = storey === 0 ? handAt(h, storey) : handAt(h, Number.decrement(storey))
	const landing = climbs && storey > 0
	const low = hand === 0 || landing ? STAIR + (landing ? 0 : LANE) : 0
	const high = hand === 1 || landing ? STAIR + (landing ? 0 : LANE) : 0
	const u0 = h.u + WALL + low
	const u1 = h.u + h.width - WALL - high
	const y = h.y + storey * STOREY
	const walled = (facing: Facing): RoomSide => (exposed(facing, storey) ? 'windows' : 'bare')
	const sidesOf = {
		[Facing.Back]: hand === 0 && !landing ? walled(Facing.On) : 'open',
		[Facing.Down]: walled(Facing.Up),
		[Facing.On]: hand === 1 && !landing ? walled(Facing.Back) : 'open',
		[Facing.Up]: walled(Facing.Down)
	} satisfies Room['sides']
	const whole = {keep: thresholds(h, storey), u0, u1, v0: h.v + WALL, v1: h.v + h.depth - WALL, y}
	const use = storey === 0 ? h.trade : m.pick(ABOVE)
	if (landing || u1 - u0 < 3 || h.trade === 'mill') {
		furnish(m, {...whole, sides: sidesOf, use: landing ? 'landing' : use})
		return
	}
	const middle = h.v + h.depth * m.roll(0.48, 0.56)
	partition(m, {u0, u1, v: middle, y})
	furnish(m, {...whole, sides: {...sidesOf, [Facing.Down]: 'bare'}, use, v1: middle - 0.1})
	furnish(m, {...whole, sides: {...sidesOf, [Facing.Up]: 'bare'}, use: storey === 0 ? BEHIND[h.trade] : m.pick(ABOVE), v0: middle + 0.1})
}

function covered(h: House) {
	return h.top !== 'flat'
}

export function raise(m: Mason, h: House, exposed: Look['exposed'], openTop: (facing: Facing) => boolean) {
	const walls = sides(h)
	const look = {exposed, loft: h.trade === 'mill' || h.top === 'crown' ? 9 : Math.max(1, h.storeys - 1)}
	const wells = Array.empty<Well>()
	forRange(0, h.storeys, storey => {
		const y = h.y + storey * STOREY
		for (const side of walls) wall(m, side, y, k => bayOf(m, h, look, side, storey, k))
		floor(m, h, y, Array.take(Array.takeRight(wells, 1), 1))
		const last = Number.increment(storey) === h.storeys
		const climbs = !last || h.top === 'flat' || h.top === 'crown'
		if (climbs) wells[storey] = stairs(m, h, storey)
		if (h.top !== 'crown') rooms(m, h, storey, climbs, exposed)
	})
	for (const u of [h.u + 0.25, h.u + h.width - 0.25]) {
		for (const v of [h.v + 0.25, h.v + h.depth - 0.25]) {
			forRange(0, h.storeys, storey => m.put('quoin', {u, v, y: h.y + storey * STOREY}, Facing.Down, [0.62, STOREY, 0.62]))
		}
	}
	const top = h.y + h.storeys * STOREY
	const well = wells[Number.decrement(h.storeys)]
	if (covered(h) && h.top !== 'crown') m.deck({u0: h.u, u1: h.u + h.width, v0: h.v, v1: h.v + h.depth, y0: top - FLOOR, y1: top})
	else if (well) floor(m, h, top, [well])
	if (h.top === 'flat') parapets(m, h, top, openTop)
	else if (h.top === 'crown' && well) lantern(m, h, top, well)
	else if (h.top === 'hip') pyramid(m, h, top)
	else pitched(m, h, top, h.top === 'long')
	if (h.top === 'gable' || h.top === 'long') {
		m.put('chimney', {u: h.u + (h.side === 0 ? h.width - 0.8 : 0.8), v: h.v + h.depth * 0.6, y: top + 0.9}, Facing.Down, [0.9, 2.6, 0.9])
	}
}
