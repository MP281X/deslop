// A building is cut from its section: storeys, stairs and the ways through first, then the walls that leave them open.
import {Array, Number, Option, Predicate, Schema} from 'effect'

import type {Block, Mark, Mason, PartName} from './mason.ts'
import {Facing} from './mason.ts'
import {clamp, forRange, larger, smaller} from './math.ts'
import {furnish, partition} from './rooms.ts'
import type {Rect, Room, Trade, Use} from './rooms.ts'

const WALL = 0.5
const BAY = 2.8
const STAIR = 1.6
const TREAD = 0.28
const ARCADE = {high: 2.9, wide: 2.2}
const PLAIN: readonly [PartName, ...PartName[]] = ['wall_a', 'wall_a', 'wall_b']
const LIGHT: readonly [PartName, ...PartName[]] = ['shutters', 'window_a', 'window_b', 'shutters']
const GABLES: Readonly<Record<Top, readonly [PartName, ...PartName[]]>> = {
	broken: ['gable_c', 'gable'],
	crown: ['gable'],
	flat: ['gable'],
	gable: ['gable', 'gable_b'],
	hip: ['gable'],
	long: ['gable', 'gable_b', 'gable'],
	ruin: ['gable_c']
}
const CROWN = {floor: 0.4, high: 7.5, pier: 1.1}
// The way left free beside the stairs.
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
const LANDINGS: readonly [Use, ...Use[]] = [
	'landing',
	'armoury',
	'nook',
	'pantry',
	'library',
	'workroom',
	'shrine',
	'dyer',
	'loft'
]
export const STOREY = 3.4
export const FLOOR = 0.34
export const DOOR = {high: 2.6, wide: 1.7}
export const RISE = STOREY / 20
const FLIGHT = 20 * TREAD

export type Top = typeof Top.Type
export const Top = Schema.Literals(['broken', 'crown', 'flat', 'gable', 'hip', 'long', 'ruin'])
const Hand = Schema.Literals([0, 1])
export type House = {
	readonly depth: number
	// The bay of the street door, counted along the front.
	readonly door: number
	// Which storey opens onto the street above or behind, -1 for none.
	readonly exit: number
	// On which hand the first stairs climb.
	readonly side: typeof Hand.Type
	readonly storeys: number
	readonly top: Top
	readonly trade: Trade
	readonly u: number
	readonly v: number
	readonly width: number
	readonly y: number
}

// Whether a wall of one storey stands free.
export type Exposed = (facing: Facing, storey: number) => boolean
type Side = {
	readonly bays: number
	readonly facing: Facing
	readonly length: number
	readonly place: (along: number, depth: number) => {readonly u: number; readonly v: number}
}

function sides(home: House) {
	const across = larger(2, Number.round(home.width / BAY, 0))
	const deep = larger(2, Number.round(home.depth / BAY, 0))
	return [
		{bays: across, facing: Facing.Down, length: home.width, place: (a, d) => ({u: home.u + a, v: home.v + d})},
		{
			bays: across,
			facing: Facing.Up,
			length: home.width,
			place: (a, d) => ({u: home.u + a, v: home.v + home.depth - d})
		},
		{bays: deep, facing: Facing.Back, length: home.depth, place: (a, d) => ({u: home.u + d, v: home.v + a})},
		{bays: deep, facing: Facing.On, length: home.depth, place: (a, d) => ({u: home.u + home.width - d, v: home.v + a})}
	] satisfies readonly [Side, Side, Side, Side]
}

// Between two of its corners.
function plot(a: Mark, b: Mark) {
	return {u0: smaller(a.u, b.u), u1: larger(a.u, b.u), v0: smaller(a.v, b.v), v1: larger(a.v, b.v)} satisfies Rect
}
type Stretch = {readonly from: number; readonly high: number; readonly low: number; readonly to: number}
function span(side: Side, stretch: Stretch) {
	return {
		...plot(side.place(stretch.from, 0), side.place(stretch.to, WALL)),
		y0: stretch.low,
		y1: stretch.high
	} satisfies Block
}

function openingOf(part: PartName) {
	if (part === 'door' || part === 'porch') return DOOR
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
		if (part === 'ruin_a' || part === 'ruin_b') {
			// One half still stands, the other comes up to the chest. Two of the four sides are seen from the other hand.
			const near = (part === 'ruin_a') !== (side.facing === Facing.Down || side.facing === Facing.On)
			forRange(0, 2, half => {
				const stretch = {
					from: (k + half / 2) * width,
					high: y + ((half === 0) === near ? 2.8 : 1.5),
					low: y,
					to: (k + Number.increment(half) / 2) * width
				}
				m.solid(span(side, stretch), 'wall')
			})
			run.from = Number.increment(k) * width
			return
		}
		const open = openingOf(part)
		if (open.wide === 0) return
		const mid = (k + 0.5) * width
		const half = (open.wide * width) / BAY / 2
		m.solid(span(side, {from: run.from, high: y + STOREY, low: y, to: mid - half}), 'wall')
		m.solid(span(side, {from: mid - half, high: y + STOREY, low: y + open.high, to: mid + half}), 'wall')
		run.from = mid + half
	})
	if (side.length - run.from > 0.01) {
		m.solid(span(side, {from: run.from, high: y + STOREY, low: y, to: side.length}), 'wall')
	}
}

type Look = {readonly exposed: Exposed; readonly loft: number}

function handAt(home: House, storey: number) {
	return (home.side + storey) % 2
}

// The stairs arrive on one hand; the door above lies on the other, so nobody steps off the last tread into a wall.
function exitBay(home: House, bays: number) {
	return handAt(home, larger(0, Number.decrement(home.exit))) === 0 ? Number.decrement(bays) : 0
}

// Where along the street behind it a house lets out, if it does.
export function backDoor(home: House) {
	const bays = larger(2, Number.round(home.width / BAY, 0))
	return home.exit < 0 ? Option.none() : Option.some(home.u + ((exitBay(home, bays) + 0.5) * home.width) / bays)
}

type Bay = {readonly k: number; readonly side: Side; readonly storey: number}
function glazing(m: Mason, home: House, look: Look, bay: Bay) {
	const lit = (bay.k + bay.storey) % 2 === 0 || m.roll() < (bay.side.facing === Facing.Up ? 0.72 : 0.48)
	if (home.top === 'ruin' && bay.storey === Number.decrement(home.storeys)) return m.roll() < 0.5 ? 'ruin_a' : 'ruin_b'
	if (bay.storey >= look.loft) return lit ? 'loft_a' : 'loft_b'
	return lit ? m.pick(LIGHT) : m.pick(PLAIN)
}

function entryOf(home: House) {
	if (home.trade === 'store' || home.trade === 'tavern') return 'arcade'
	return home.side === 0 || home.top === 'crown' ? 'porch' : 'door'
}

function bayOf(m: Mason, home: House, look: Look, bay: Bay) {
	if (bay.side.facing === Facing.Down && bay.storey === 0 && bay.k === home.door) {
		return entryOf(home)
	}
	if (bay.side.facing === Facing.Up && bay.storey === home.exit && bay.k === exitBay(home, bay.side.bays)) return 'door'
	if (!look.exposed(bay.side.facing, bay.storey)) return 'wall_a'
	return glazing(m, home, look, bay)
}

type Well = {readonly u0: number; readonly u1: number; readonly v0: number; readonly v1: number}
function stairs(m: Mason, home: House, storey: number) {
	const hand = handAt(home, storey)
	const up = storey % 2 === 0
	const u0 = hand === 0 ? home.u + WALL : home.u + home.width - WALL - STAIR
	const slack = home.depth - 2 * WALL - FLIGHT
	const y = home.y + storey * STOREY
	// Room to turn at the foot, and a landing at the head.
	const v0 = home.v + WALL + slack / 2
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

function floor(m: Mason, home: House, y: number, well: readonly Well[]) {
	const part = y > home.y + 0.1 ? 'boards' : 'slab'
	// Upstairs the walls frame the boards. Downstairs they rest on the slab.
	const inset = part === 'slab' ? 0 : WALL
	const inner = {
		u0: home.u + inset,
		u1: home.u + home.width - inset,
		v0: home.v + inset,
		v1: home.v + home.depth - inset
	}
	const level = {y0: y - FLOOR, y1: y}
	const hole = well[0]
	if (Predicate.isUndefined(hole)) {
		m.deck({...inner, ...level}, part)
		return
	}
	const left = hole.u0 - inner.u0 > 0.1
	m.deck({...inner, ...level, ...(left ? {u1: hole.u0} : {u0: hole.u1})}, part)
	const strip = {...level, u0: hole.u0, u1: hole.u1}
	m.deck({...strip, v0: inner.v0, v1: hole.v0}, part)
	m.deck({...strip, v0: hole.v1, v1: inner.v1}, part)
	// A rail along the open side; the stairs arrive at one end and nothing bars it.
	const u = left ? hole.u0 : hole.u1
	m.solid({...hole, u0: u - 0.07, u1: u + 0.07, y0: y, y1: y + 1.05}, 'rail', {stand: false})
	m.put('rail', {u, v: (hole.v0 + hole.v1) / 2, y}, Facing.Back, [hole.v1 - hole.v0, 1.05, 0.14])
}

function parapets(m: Mason, home: House, y: number, open: (facing: Facing) => boolean) {
	for (const side of Array.filter(sides(home), one => !open(one.facing))) {
		const width = side.length / side.bays
		m.solid(span(side, {from: 0, high: Number.increment(y), low: y, to: side.length}), 'parapet')
		forRange(0, side.bays, k => {
			const at = side.place((k + 0.5) * width, 0.25)
			m.put('parapet', {...at, y}, side.facing, [width, 1, 0.42])
		})
	}
}

type Pitch = {readonly along: boolean; readonly high: number; readonly length: number; readonly run: number}
function slopes(m: Mason, home: House, y: number, pitch: Pitch) {
	const eave = 0.35
	const bays = larger(2, Number.round(pitch.length / BAY, 0))
	const width = pitch.length / bays
	const broken = home.top === 'broken' ? Math.floor(m.roll(0, bays)) : -1
	forRange(0, bays * 2, k => {
		const back = k % 2 === 1
		const s = (Math.floor(k / 2) + 0.5) * width
		const across = (pitch.run + eave) / 2 - eave
		const a = back ? 2 * pitch.run - across : across
		const size = [width, pitch.high * (1 + eave / pitch.run), pitch.run + eave] as const
		const at = pitch.along ? {u: home.u + s, v: home.v + a} : {u: home.u + a, v: home.v + s}
		const lengthways = back ? Facing.Up : Facing.Down
		const crossways = back ? Facing.On : Facing.Back
		m.put(
			Math.floor(k / 2) === broken && !back ? 'roof_broken' : 'roof',
			{...at, y: y - (pitch.high * eave) / pitch.run},
			pitch.along ? lengthways : crossways,
			size
		)
	})
}

// Four courses of a pitched roof take a foot like broad steps; the drawn slope runs through their edges.
function pitched(m: Mason, home: House, y: number) {
	const along = home.top === 'long'
	const run = (along ? home.depth : home.width) / 2
	const length = along ? home.width : home.depth
	const high = run * (m.style === 'comb' ? 1.3 : 0.92)
	slopes(m, home, y, {along, high, length, run})
	const ends = m.pick(GABLES[home.top])
	Array.forEach(along ? [Facing.Back, Facing.On] : [Facing.Down, Facing.Up], (facing, end) => {
		const s = WALL / 2 + end * (length - WALL)
		const at = along ? {u: home.u + s, v: home.v + run} : {u: home.u + run, v: home.v + s}
		m.put(ends, {...at, y}, facing, [2 * run, high, WALL])
	})
	forRange(0, 4, k => {
		const inset = (run * (k + 0.5)) / 4
		const low = y + (high * k) / 4
		const block = along
			? {u0: home.u, u1: home.u + length, v0: home.v + inset, v1: home.v + 2 * run - inset}
			: {u0: home.u + inset, u1: home.u + 2 * run - inset, v0: home.v, v1: home.v + length}
		m.solid({...block, y0: low, y1: low + high / 4}, 'roof')
	})
}

function lantern(m: Mason, home: House, y: number) {
	const size = [home.width + 0.3, CROWN.high, home.depth + 0.3] as const
	m.put('crown', {u: home.u + home.width / 2, v: home.v + home.depth / 2, y: y - CROWN.floor}, Facing.Down, size)
	for (const u of [home.u, home.u + home.width - CROWN.pier]) {
		for (const v of [home.v, home.v + home.depth - CROWN.pier]) {
			m.solid({u0: u, u1: u + CROWN.pier, v0: v, v1: v + CROWN.pier, y0: y, y1: y + 3.2}, 'crown')
		}
	}
	m.solid({u0: home.u, u1: home.u + home.width, v0: home.v, v1: home.v + home.depth, y0: y + 3.2, y1: y + 7}, 'crown', {
		stand: false
	})
}

type Cover = {readonly openTop: (facing: Facing) => boolean; readonly well: Option.Option<Well>}
// What closes the top: a terrace, a lantern, a pyramid or a pitched roof with its chimney.
function roof(m: Mason, home: House, y: number, cover: Cover) {
	if (home.top === 'flat') {
		parapets(m, home, y, cover.openTop)
	} else if (home.top === 'crown' && Option.isSome(cover.well)) {
		lantern(m, home, y)
	} else if (home.top === 'hip') {
		const high = larger(home.width, home.depth) * 0.86
		m.put('hip', {u: home.u + home.width / 2, v: home.v + home.depth / 2, y}, Facing.Down, [
			home.width + 0.7,
			high,
			home.depth + 0.7
		])
		forRange(0, 4, k => {
			const a = (home.width * (k + 0.5)) / 8
			const b = (home.depth * (k + 0.5)) / 8
			const block = {u0: home.u + a, u1: home.u + home.width - a, v0: home.v + b, v1: home.v + home.depth - b}
			m.solid({...block, y0: y + (high * k) / 4, y1: y + (high * Number.increment(k)) / 4}, 'roof')
		})
	} else {
		pitched(m, home, y)
	}
	if (home.top === 'gable' || home.top === 'long') {
		m.put(
			'chimney',
			{u: home.u + (home.side === 0 ? home.width - 0.8 : 0.8), v: home.v + home.depth * 0.6, y: y + 0.9},
			Facing.Down,
			[0.9, 2.6, 0.9]
		)
	}
}

function before(side: Side, bay: number) {
	const middle = ((bay + 0.5) * side.length) / side.bays
	return plot(side.place(middle - 1.15, WALL), side.place(middle + 1.15, WALL + 1.7))
}

// Before every opening the floor stays clear.
function thresholds(home: House, storey: number) {
	const [front, back] = sides(home)
	return [
		...(storey === 0 ? [before(front, home.door)] : []),
		...(storey === home.exit ? [before(back, exitBay(home, back.bays))] : [])
	]
}

type Level = {readonly climbs: boolean; readonly storey: number}
type Stairwell = {readonly hand: number; readonly landing: boolean; readonly storey: number}
// What the four walls of the lived-in part can take. On a landing one goes from stairs to stairs along one end: the other
// end is furnished.
function wallsOf(at: Stairwell, exposed: Exposed) {
	const busy = at.storey % 2 === 0 ? Facing.Down : Facing.Up
	function walled(facing: Facing) {
		if (at.landing && facing === busy) return 'open'
		return exposed(facing, at.storey) ? 'windows' : 'bare'
	}
	return {
		[Facing.Back]: at.hand === 0 && !at.landing ? walled(Facing.On) : 'open',
		[Facing.Down]: walled(Facing.Up),
		[Facing.On]: at.hand === 1 && !at.landing ? walled(Facing.Back) : 'open',
		[Facing.Up]: walled(Facing.Down)
	} satisfies Room['sides']
}

// Stairs and a lane beside them take one hand; what is left across from them is lived in.
function lived(home: House, level: Level, exposed: Exposed) {
	const hand = handAt(home, level.storey === 0 ? level.storey : Number.decrement(level.storey))
	const landing = level.climbs && level.storey > 0
	const taken = STAIR + (landing ? 0 : LANE)
	const low = hand === 0 || landing ? taken : 0
	const high = hand === 1 || landing ? taken : 0
	return {
		landing,
		whole: {
			keep: thresholds(home, level.storey),
			sides: wallsOf({hand, landing, storey: level.storey}, exposed),
			u0: home.u + WALL + low,
			u1: home.u + home.width - WALL - high,
			v0: home.v + WALL,
			v1: home.v + home.depth - WALL,
			y: home.y + level.storey * STOREY
		}
	}
}

// One room, or two where it is wide.
function rooms(m: Mason, home: House, level: Level, exposed: Exposed) {
	const part = lived(home, level, exposed)
	const use = level.storey === 0 ? home.trade : m.pick(ABOVE)
	if (part.landing || part.whole.u1 - part.whole.u0 < 3 || home.trade === 'mill') {
		furnish(m, {...part.whole, use: part.landing ? m.pick(LANDINGS) : use})
		return
	}
	const middle = home.v + home.depth * m.roll(0.48, 0.56)
	partition(m, {u0: part.whole.u0, u1: part.whole.u1, v: middle, y: part.whole.y})
	furnish(m, {...part.whole, sides: {...part.whole.sides, [Facing.Down]: 'bare'}, use, v1: middle - 0.1})
	furnish(m, {
		...part.whole,
		sides: {...part.whole.sides, [Facing.Up]: 'bare'},
		use: level.storey === 0 ? BEHIND[home.trade] : m.pick(ABOVE),
		v0: middle + 0.1
	})
}

type Shell = {readonly below: readonly Well[]; readonly look: Look; readonly walls: ReturnType<typeof sides>}
// One storey: its walls, the floor over the stairs below, its own stairs and its rooms. Gives back the stairwell.
function storeyOf(m: Mason, home: House, storey: number, shell: Shell) {
	const y = home.y + storey * STOREY
	for (const side of shell.walls) wall(m, side, y, k => bayOf(m, home, shell.look, {k, side, storey}))
	floor(m, home, y, Array.takeRight(shell.below, 1))
	const last = Number.increment(storey) === home.storeys
	const climbs = !last || home.top === 'flat' || home.top === 'crown'
	const well = climbs ? Option.some(stairs(m, home, storey)) : Option.none()
	if (!(last && home.top === 'ruin')) rooms(m, home, {climbs, storey}, shell.look.exposed)
	return well
}

function quoins(m: Mason, home: House) {
	for (const u of [home.u + 0.25, home.u + home.width - 0.25]) {
		for (const v of [home.v + 0.25, home.v + home.depth - 0.25]) {
			forRange(0, home.top === 'ruin' ? Number.decrement(home.storeys) : home.storeys, storey =>
				m.put('quoin', {u, v, y: home.y + storey * STOREY}, Facing.Down, [0.62, STOREY, 0.62])
			)
		}
	}
}

// Over the last storey: a floor under a roof, or one with the stairwell left open.
function ceiling(m: Mason, home: House, y: number, well: Option.Option<Well>) {
	if (home.top !== 'flat' && home.top !== 'crown') {
		m.deck({u0: home.u, u1: home.u + home.width, v0: home.v, v1: home.v + home.depth, y0: y - FLOOR, y1: y})
		return
	}
	Option.map(well, hole => floor(m, home, y, [hole]))
}

function orielOf(m: Mason, home: House, front: Side, width: number) {
	if (home.storeys <= 1 || home.top === 'crown' || m.roll() >= 0.62) return
	const storey = home.storeys > 2 && m.roll() < 0.55 ? 2 : 1
	if (home.top === 'ruin' && Number.increment(storey) >= home.storeys) return
	const at = (Math.floor(m.roll(0, front.bays)) + 0.5) * width
	const y = home.y + storey * STOREY
	m.put('oriel', {...front.place(at, -0.6), y}, Facing.Down, [smaller(width, BAY), STOREY, 1.3])
	const a = front.place(at - 1.3, -1.2)
	const b = front.place(at + 1.3, 0)
	m.solid({u0: a.u, u1: b.u, v0: a.v, v1: b.v, y0: y + 0.3, y1: y + STOREY}, 'wall')
}

// Leaning pent roof on timber posts over the street front (only on timber-lane towns), plus a warm wall lantern.
function eavesOf(m: Mason, home: House, front: Side, eave: {readonly pent: boolean; readonly width: number}) {
	if (eave.pent && home.top !== 'ruin' && home.top !== 'crown' && m.style !== 'comb' && m.roll() < 0.65) {
		const eaves = home.y + 2.95
		forRange(0, front.bays, k => {
			m.put('roof', {u: home.u + (k + 0.5) * eave.width, v: home.v - 0.68, y: eaves}, Facing.Down, [
				eave.width,
				1,
				1.48
			])
		})
		forRange(0, Number.increment(front.bays), k => {
			const u = clamp(home.u + k * eave.width, home.u + 0.22, home.u + home.width - 0.22)
			m.put('post', {u, v: home.v - 1.18, y: home.y}, Facing.Down, [0.24, 3.02, 0.24])
			m.solid({u0: u - 0.12, u1: u + 0.12, v0: home.v - 1.3, v1: home.v - 1.06, y0: home.y, y1: eaves}, 'perch')
		})
		m.solid(
			{u0: home.u, u1: home.u + home.width, v0: home.v - 1.36, v1: home.v, y0: eaves + 0.05, y1: eaves + 0.52},
			'roof'
		)
	}
	if (home.top === 'ruin' || m.roll() >= 0.72) return
	const sideBay = home.door === 0 ? Number.decrement(front.bays) : 0
	const u = home.u + (sideBay + 0.5) * eave.width
	const y = home.y + 3.25
	m.put('boards', {u, v: home.v - 0.48, y}, Facing.Down, [0.2, 0.22, 0.96])
	m.put('lamp', {u, v: home.v - 0.88, y: y - 0.32}, Facing.Down, [0.72, 0.96, 0.72])
}

// What stands out over the street: a bay window borne on corbels, pent roof, wall lantern, or roof dormers.
function dress(m: Mason, home: House, top: number, options: {readonly pent: boolean}) {
	const front = sides(home)[0]
	const width = front.length / front.bays
	orielOf(m, home, front, width)
	eavesOf(m, home, front, {pent: options.pent, width})
	if (home.top !== 'long' || m.style === 'comb') return
	const run = home.depth / 2
	forRange(0, front.bays, k => {
		if (m.roll() < 0.4) return
		const at = {u: home.u + (k + 0.5) * width, v: home.v + run * 0.42, y: top + run * 0.92 * 0.24}
		m.put('dormer', at, Facing.Down, [1.8, 2, 1.8])
		m.solid({u0: at.u - 0.8, u1: at.u + 0.8, v0: at.v - 0.8, v1: at.v + 0.8, y0: at.y, y1: at.y + 1.7}, 'roof')
	})
}

export function raise(
	m: Mason,
	home: House,
	exposed: Exposed,
	options: {readonly openTop: (facing: Facing) => boolean; readonly pent: boolean}
) {
	const walls = sides(home)
	const loft = home.trade === 'mill' || home.top === 'crown' ? 9 : larger(1, Number.decrement(home.storeys))
	const wells = Array.empty<Well>()
	forRange(0, home.storeys, storey => {
		Option.map(storeyOf(m, home, storey, {below: wells, look: {exposed, loft}, walls}), hole => {
			wells[storey] = hole
		})
	})
	quoins(m, home)
	if (home.top === 'ruin') return
	const top = home.y + home.storeys * STOREY
	const well = Array.get(wells, Number.decrement(home.storeys))
	ceiling(m, home, top, well)
	roof(m, home, top, {openTop: options.openTop, well})
	dress(m, home, top, {pent: options.pent})
}
