// A ward climbs a slope: a wide bending avenue rises from gate to summit keep, crossed by contour streets, overhead
// sky-bridges, banner lines and lantern booms, with courts at the turns and open views over water and valley.
import {Array, Function, HashSet, Number, Option, Order, Predicate, Schema, Struct, pipe} from 'effect'

import {edgeOf} from './edges.ts'
import type {RimMode} from './edges.ts'
import {Errand} from './errand.ts'
import {exactSin} from './exact.ts'
import {RISE, STOREY, backDoor, raise} from './house.ts'
import type {House, Top} from './house.ts'
import {Facing, Frame, Mason, Style} from './mason.ts'
import {clamp, forRange, larger, lerp, smaller, smooth} from './math.ts'
import type {Trade} from './rooms.ts'
import {occupySquare} from './squares.ts'
import {Yard} from './yard.ts'

// What stands over the gates of a town's streets, whatever its crown: a hall of so many storeys, or towers so far to the
// side of the middle. One without a passage is two bare ribs.
const GATES: readonly [Gate, ...Gate[]] = [
	{passage: 6.2, storeys: 0, towers: [{aside: 0, high: 13.4, wide: 3.4}]},
	{
		passage: 7.6,
		storeys: 0,
		towers: [
			{aside: -0.34, high: 10.5, wide: 3.2},
			{aside: 0.34, high: 10.5, wide: 3.2}
		]
	},
	{passage: 6.2, storeys: 1, towers: []},
	{passage: 8.6, storeys: 0, towers: [{aside: -0.34, high: 13, wide: 2.6}]},
	{passage: 0, storeys: 0, towers: [{aside: 0.65, high: 14, wide: 3.3}]},
	{
		passage: 7.2,
		storeys: 0,
		towers: [
			{aside: -0.34, high: 14, wide: 3.4},
			{aside: 0.34, high: 7, wide: 3}
		]
	},
	{passage: 6.2, storeys: 2, towers: []},
	{passage: 10.4, storeys: 0, towers: []}
]
const DEPTH = 10
// The wall that holds the next street up; its top is that street's edge and hides the step in the ground.
const HOLD = 1.2
const PAVING = 0.34
const FLANK = 2.4
const FADE = 18
// Snow slides off a steep roof; in the wood hardly one is whole.
const TOPS: Readonly<Record<Style, readonly [Top, ...Top[]]>> = {
	comb: ['long', 'gable', 'long', 'hip'],
	open: ['long', 'hip', 'gable', 'long', 'hip'],
	root: ['ruin', 'broken', 'long', 'ruin', 'gable'],
	split: ['gable', 'long', 'hip', 'gable', 'long', 'broken']
}
const FLATS: Readonly<Record<Style, number>> = {comb: 0, open: 0.34, root: 0.24, split: 0.42}
const RIM_MODE: Readonly<Record<Crown, RimMode>> = {
	abbey: 'cloister',
	bastion: 'battlement',
	citadel: 'market',
	spire: 'promenade',
	stronghold: 'balconies'
}
// A climb is a stair one could hold a feast on in one town, a lane between leaning houses in the next.
const WIDER: Readonly<Record<Crown, number>> = {abbey: 0, bastion: 1, citadel: -1.2, spire: 2.4, stronghold: -2.4}
const TRADES: readonly [Trade, ...Trade[]] = ['home', 'store', 'forge', 'weaver', 'bakery', 'tavern', 'chapel', 'home']
const FLIGHT = {rise: 10 * RISE, run: 3.2}
// Depth of the raised summit plinth reserved at the top of a landmark ward.
export const SUMMIT = 17.6
export const STREET = 5.2
// How deep a house is that stands alone.
export const HAMLET = 9.4
const ROW = STREET + DEPTH

export type Rise = typeof Rise.Type
export const Rise = Schema.Literals([0, 1])
export const River = Schema.Literals([0, 1, 'none'])
type Tower = {readonly aside: number; readonly high: number; readonly wide: number}
type Gate = {readonly passage: number; readonly storeys: number; readonly towers: readonly Tower[]}
const Dir = Schema.Literals([-1, 1])
const Use = Schema.Literals(['alley', 'court', 'house', 'ruin'])
export type Crown = typeof Crown.Type
export const Crown = Schema.Literals(['abbey', 'bastion', 'citadel', 'spire', 'stronghold'])
export type WardOptions = typeof WardOptions.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- The builder and terrain workers exchange plain lots by structured clone.
export const WardOptions = Schema.Struct({
	at: Schema.Struct({x: Schema.Finite, z: Schema.Finite}),
	crown: Crown,
	key: Schema.Tuple([Schema.Int, Schema.Int, Schema.Int]),
	landmark: Schema.Boolean,
	length: Schema.Finite,
	// How many storeys each street lies above the one before it.
	rise: Rise,
	// The end of the ward that the water runs past.
	river: River,
	rows: Schema.Int,
	style: Style,
	uphill: Schema.Struct({x: Schema.Finite, z: Schema.Finite}),
	y: Schema.Finite
})
export type Front = {readonly u: number; readonly width: number}
type Lot = Front & {readonly kind: typeof Use.Type}
type Ways = readonly [Lot, ...Lot[]]

export function rowAt(k: number) {
	return k * ROW
}

// Cut a stretch of street into frontages of five and a half to ten metres, leaving nothing over.
function frontages(m: Mason, from: number, to: number) {
	const left = to - from
	if (left < 5.6) return []
	const shares = Array.makeBy(larger(1, Math.floor(left / 7.4)), () => m.roll(0.76, 1.28))
	const all = Number.sumAll(shares)
	const at = {u: from}
	return Array.map(shares, share => {
		const width = (left * share) / all
		const lot = {kind: 'house', u: at.u, width} satisfies Lot
		at.u += width
		return lot
	})
}

// A single processional climb through successive terraces. The bend shifts at a landing, never mid-flight,
// keeping consecutive flights visually overlapping so each turn frames the next arch and the summit keep.
export function streets(options: WardOptions) {
	const m = new Mason(new Frame(options.at, options.uphill), options.key, options.style)
	const course = m.roll() < 0.5 ? -1 : 1
	const sCurve = options.rows >= 3 && m.roll() < 0.45
	const baseSpan = {comb: 7.4, open: 9.2, root: 8.2, split: 8.8}[options.style] + WIDER[options.crown]
	const span = larger(4.8, smaller(baseSpan, options.length - 12.4))
	const bend = course * smaller(m.roll(1.5, 2.8), larger(0, (options.length - span - 12) / larger(1, options.rows)))
	const centre = options.length / 2 + m.roll(-0.08, 0.08) * options.length
	const count = larger(1, options.rows)
	const list = Array.makeBy(count, row => {
		const width = clamp(span + m.roll(-0.6, 0.6), 4.8, larger(4.8, options.length - 12))
		const mid =
			centre +
			(sCurve
				? exactSin((row / larger(1, Number.decrement(count))) * Math.PI) * bend * 1.15
				: bend * (row - Number.decrement(count) / 2)) +
			m.roll(-0.35, 0.35)
		return {kind: 'alley', u: clamp(mid - width / 2, 5.8, options.length - width - 5.8), width} satisfies Lot
	})
	return Array.isReadonlyArrayNonEmpty(list)
		? list
		: ([{kind: 'alley', u: options.length / 2 - 2.4, width: 4.8}] as const)
}

function lotsOf(m: Mason, options: WardOptions, way: Lot, line: {readonly left: boolean; readonly square: boolean}) {
	const end = way.u + way.width
	const space = line.left ? way.u : options.length - end
	if (!line.square || space < 10.2) return [...frontages(m, 0, way.u), way, ...frontages(m, end, options.length)]
	const width = space >= 16.2 ? smaller(space - 5.8, m.roll(10.2, 12.6)) : space
	const plaza = {kind: 'court', u: line.left ? way.u - width : end, width} satisfies Lot
	return line.left
		? [...frontages(m, 0, plaza.u), plaza, way, ...frontages(m, end, options.length)]
		: [...frontages(m, 0, way.u), way, plaza, ...frontages(m, end + width, options.length)]
}

// A house lets out onto the street above, on level ground onto the one behind, a flat-roofed one by its roof.
function exitOf(options: {readonly rise: Rise}, roof: {readonly flat: boolean}) {
	if (options.rise === 0) return 0
	return roof.flat ? -1 : 1
}

function storeysFor(
	m: Mason,
	options: {readonly crown: Crown; readonly flank: boolean; readonly flat: boolean; readonly row: number}
) {
	if (options.flat) return 1
	if (options.crown === 'stronghold' && !options.flank) return m.roll() < 0.42 ? 2 : 4
	if (options.crown === 'spire' && options.row === 0 && !options.flank) return 2
	return options.flank ? 3 + Math.floor(m.roll(0, 1.45)) : 2 + Math.floor(m.roll(0, 1.75))
}

type Taste = {readonly flank: boolean; readonly mill: boolean; readonly row: number; readonly through: boolean}
type Ground = {readonly crown: Crown; readonly rise: Rise; readonly style: Style; readonly y: number}
function design(m: Mason, options: Ground, lot: Front, taste: Taste) {
	// Any deeper and the stairs inside lose the room to turn at their foot.
	const setback = m.roll() < 0.58 ? m.roll(0.24, 0.5) : 0
	const flat = !taste.flank && !taste.through && m.roll() < FLATS[options.style]
	const side = m.roll() < 0.5 ? 0 : 1
	const bays = larger(2, Number.round(lot.width / 2.8, 0))
	const ordinary = flat ? 'flat' : m.pick(TOPS[options.style])
	return {
		depth: DEPTH - setback,
		// The street door never opens against the foot of the stairs.
		door: Number.increment(Math.floor(m.roll(0, Number.decrement(bays)))) - side,
		exit: exitOf(options, {flat}),
		side,
		storeys: storeysFor(m, {crown: options.crown, flank: taste.flank, flat, row: taste.row}),
		top: ordinary,
		trade: taste.mill ? 'mill' : m.pick(TRADES),
		u: lot.u,
		v: rowAt(taste.row) + STREET + setback,
		width: lot.width,
		y: options.y + taste.row * options.rise * STOREY
	} satisfies House
}

// What a passer-by tells two houses apart by.
export function signature(home: House) {
	return `${Number.round(home.width / 2.8, 0)}:${home.storeys}:${home.top}:${home.door}:${home.exit}:${home.depth > 9.99 ? 0 : 1}`
}

// Whether two houses that stand in one view are told apart at a glance: by their roof, and side by side also by height.
function isUnlike(one: House, other: House) {
	const beside = one.v - other.v < ROW / 2
	const joint = beside ? 0.1 : 0
	if (one.u > other.u + other.width + joint || other.u > one.u + one.width + joint) return true
	return one.top !== other.top && (!beside || one.storeys !== other.storeys)
}

// The high gate opens onto the street or hillside. Its lower edge follows the spring in three chords,
// leaving full headroom for walking and swinging underneath.
export function arch(
	m: Mason,
	at: {readonly u: number; readonly v: number; readonly y: number},
	facing: Facing,
	size: readonly [number, number]
) {
	const [width, height] = size
	const along = facing === Facing.Down || facing === Facing.Up
	function span(low: number, high: number, from: number) {
		const a = low * width
		const b = high * width
		const plot = along
			? {u0: at.u + a, u1: at.u + b, v0: at.v - 0.9, v1: at.v + 0.9}
			: {u0: at.u - 0.9, u1: at.u + 0.9, v0: at.v + a, v1: at.v + b}
		m.solid({...plot, y0: at.y + from * height, y1: at.y + height}, 'perch')
	}
	m.put('gate', at, facing, [width, height, 1.8])
	span(-0.5, -0.272, 0)
	span(0.272, 0.5, 0)
	span(-0.272, -0.195, 0.723)
	span(0.195, 0.272, 0.723)
	span(-0.195, 0.195, 0.81)
}

// A watch turret crowning a gate, plinth corner, or ridge bastion.
export function turret(
	m: Mason,
	at: {readonly u: number; readonly v: number; readonly y: number},
	h: number,
	w: number
) {
	m.put('watch', at, Facing.Down, [w, h, w])
	function course(r: number, from: number, to: number) {
		m.solid(
			{u0: at.u - w * r, u1: at.u + w * r, v0: at.v - w * r, v1: at.v + w * r, y0: at.y + from * h, y1: at.y + to * h},
			'perch'
		)
	}
	course(0.34, 0, 0.53)
	course(0.42, 0.53, 0.78)
	course(0.465, 0.78, 0.85)
	course(0.23, 0.85, 0.96)
}

function bridgeParapets(
	m: Mason,
	at: {readonly along: boolean; readonly u: number; readonly v: number; readonly y: number},
	size: {readonly half: number; readonly span: number},
	deck: {readonly u0: number; readonly u1: number; readonly v0: number; readonly v1: number}
) {
	const n = larger(1, Number.round(size.span / 3.1, 0))
	const piece = size.span / n
	for (const side of [-1, 1]) {
		const off = side * (size.half - 0.21)
		const solid = at.along
			? {u0: deck.u0, u1: deck.u1, v0: at.v + off - 0.21, v1: at.v + off + 0.21}
			: {u0: at.u + off - 0.21, u1: at.u + off + 0.21, v0: deck.v0, v1: deck.v1}
		m.solid({...solid, y0: at.y, y1: Number.increment(at.y)}, 'parapet')
		forRange(0, n, k => {
			const pos = at.along
				? {u: deck.u0 + (k + 0.5) * piece, v: at.v + off}
				: {u: at.u + off, v: deck.v0 + (k + 0.5) * piece}
			m.put('parapet', {...pos, y: at.y}, at.along ? Facing.Down : Facing.On, [piece, 1, 0.42])
		})
	}
}

// A vaulted stone sky-bridge crossing overhead from roof to roof or terrace to bastion, with parapets and an underside lamp.
function skyBridge(
	m: Mason,
	at: {readonly along: boolean; readonly u: number; readonly v: number; readonly y: number},
	size: {readonly half: number; readonly high: number; readonly span: number}
) {
	const deck = {
		u0: at.along ? at.u - size.span / 2 : at.u - size.half,
		u1: at.along ? at.u + size.span / 2 : at.u + size.half,
		v0: at.along ? at.v - size.half : at.v - size.span / 2,
		v1: at.along ? at.v + size.half : at.v + size.span / 2
	}
	m.put('span', {u: at.u, v: at.v, y: at.y - PAVING - size.high}, at.along ? Facing.Down : Facing.On, [
		size.span,
		size.high,
		size.half * 2
	])
	m.deck({...deck, y0: at.y - PAVING, y1: at.y})
	// Crown and haunches match the arch curve so walking and swinging underneath never clip.
	for (const part of [
		{from: -0.5, low: 0.88, to: -0.35},
		{from: -0.35, low: 0.42, to: -0.19},
		{from: -0.19, low: 0.2, to: 0.19},
		{from: 0.19, low: 0.42, to: 0.35},
		{from: 0.35, low: 0.88, to: 0.5}
	]) {
		const block = at.along
			? {u0: at.u + part.from * size.span, u1: at.u + part.to * size.span, v0: deck.v0, v1: deck.v1}
			: {u0: deck.u0, u1: deck.u1, v0: at.v + part.from * size.span, v1: at.v + part.to * size.span}
		m.solid({...block, y0: at.y - PAVING - part.low * size.high, y1: at.y - PAVING}, 'span')
	}
	bridgeParapets(m, at, size, deck)
	// Warm lantern hanging from one haunch under the bridge.
	const lampU = at.along ? at.u + size.span * 0.26 : at.u
	const lampV = at.along ? at.v : at.v + size.span * 0.26
	m.put('lamp', {u: lampU, v: lampV, y: at.y - PAVING - size.high * 0.52}, Facing.Down, [0.78, 1, 0.78])
}

// A timber crane/lantern boom jutting out from an upper wall: gives a natural architectural rope hold without hanging posts.
function boom(
	m: Mason,
	at: {
		readonly along: boolean
		readonly dir: typeof Dir.Type
		readonly long: number
		readonly u: number
		readonly v: number
		readonly y: number
	}
) {
	const mid = at.dir * (at.long / 2)
	const tip = at.dir * (at.long - 0.45)
	if (at.along) {
		m.put('boards', {u: at.u + mid, v: at.v, y: at.y}, Facing.On, [0.42, 0.38, at.long])
		m.solid(
			{
				u0: smaller(at.u, at.u + at.dir * at.long),
				u1: larger(at.u, at.u + at.dir * at.long),
				v0: at.v - 0.26,
				v1: at.v + 0.26,
				y0: at.y,
				y1: at.y + 0.38
			},
			'perch'
		)
		m.put('lamp', {u: at.u + tip, v: at.v, y: at.y - 0.95}, Facing.Down, [0.76, 0.98, 0.76])
	} else {
		m.put('boards', {u: at.u, v: at.v + mid, y: at.y}, Facing.Down, [0.42, 0.38, at.long])
		m.solid(
			{
				u0: at.u - 0.26,
				u1: at.u + 0.26,
				v0: smaller(at.v, at.v + at.dir * at.long),
				v1: larger(at.v, at.v + at.dir * at.long),
				y0: at.y,
				y1: at.y + 0.38
			},
			'perch'
		)
		m.put('lamp', {u: at.u, v: at.v + tip, y: at.y - 0.95}, Facing.Down, [0.76, 0.98, 0.76])
	}
}

// Banners strung high across a street directly between opposing eaves (never floating posts).
function bannerLine(
	m: Mason,
	at: {readonly along: boolean; readonly u: number; readonly v: number; readonly y: number},
	gap: number
) {
	const high = at.y + m.roll(6.6, 8.2)
	const scale = clamp(gap / 7.2, 0.72, 1.15)
	const low = high - 4.8 * scale
	const facing = at.along ? Facing.Down : Facing.On
	m.put('streamers', {u: at.u, v: at.v, y: low}, facing, [(gap * 6.4) / 6, 5.4 * scale, 0.6])
}

// Scaled stone vault ribs spanning cleanly within an avenue or contour street without poking into flanking houses.
function ribSpan(
	m: Mason,
	at: {readonly along: boolean; readonly span: number; readonly u: number; readonly v: number; readonly y: number}
) {
	const half = at.span / 2
	const pair = at.along ? ([Facing.Down, Facing.Up] as const) : ([Facing.On, Facing.Back] as const)
	for (const hand of [-1, 1]) {
		const pos = at.along ? {u: at.u - hand * (half / 2), v: at.v} : {u: at.u, v: at.v - hand * (half / 2)}
		m.put('vault_rib', {...pos, y: at.y - 0.1}, hand === 1 ? pair[1] : pair[0], [half, 6.5, 0.8])
	}
	for (const hand of [-1, 1]) {
		const leg = at.along ? {u: at.u + hand * half * 0.93, v: at.v} : {u: at.u, v: at.v + hand * half * 0.93}
		m.solid({u0: leg.u - 0.3, u1: leg.u + 0.3, v0: leg.v - 0.3, v1: leg.v + 0.3, y0: at.y, y1: at.y + 2.8}, 'column')
	}
	const box = at.along
		? {u0: at.u - half * 0.45, u1: at.u + half * 0.45, v0: at.v - 0.35, v1: at.v + 0.35}
		: {u0: at.u - 0.35, u1: at.u + 0.35, v0: at.v - half * 0.45, v1: at.v + half * 0.45}
	m.solid({...box, y0: at.y + 5.4, y1: at.y + 6.4}, 'perch')
}

// Neighbouring towns never share one.
function gateOf(options: WardOptions) {
	const turn = (options.key[0] * 3 + options.key[1]) % GATES.length
	return GATES[turn < 0 ? turn + GATES.length : turn] ?? GATES[0]
}

// A pitched hall with lit windows over the passage of a gate across a street.
function hall(
	m: Mason,
	at: {readonly u: number; readonly v: number; readonly y: number},
	width: number,
	storeys: number
) {
	m.solid(
		{u0: at.u - 1.2, u1: at.u + 1.2, v0: at.v - width / 2, v1: at.v + width / 2, y0: at.y, y1: at.y + storeys * STOREY},
		'wall'
	)
	const top = at.y + storeys * STOREY
	for (const side of [
		{facing: Facing.Back, hand: -1},
		{facing: Facing.On, hand: 1}
	]) {
		forRange(0, storeys, k =>
			m.put('window_a', {u: at.u + side.hand * 1.1, v: at.v, y: at.y + k * STOREY}, side.facing, [width, STOREY, 0.5])
		)
		m.put('roof', {u: at.u + side.hand * 0.75, v: at.v, y: top}, side.facing, [width + 0.4, 2.2, 1.8])
	}
	m.put('gable', {u: at.u, v: at.v - width / 2, y: top}, Facing.Down, [3, 2.2, 0.5])
	m.put('gable', {u: at.u, v: at.v + width / 2, y: top}, Facing.Up, [3, 2.2, 0.5])
	m.put('lamp', {...at, y: at.y - 1.4}, Facing.Down, [0.78, 1, 0.78])
}

// Halfway along a street a gate between two houses breaks the long run in two: the next goal is never far, and it frames
// the one behind it. Spire towns keep theirs open.
function streetGate(m: Mason, gate: Gate, at: {readonly row: number; readonly u: number; readonly y: number}) {
	// On the lowest street its outer pier stands on the rim.
	const low = at.row === 0 ? -1.4 : 0
	const span = STREET - low
	const mid = {u: at.u, v: rowAt(at.row) + (low + STREET) / 2, y: at.y}
	if (gate.passage === 0) {
		ribSpan(m, {along: false, span, ...mid})
		return
	}
	const high = smaller(7.4, gate.passage)
	arch(m, mid, Facing.On, [span, high])
	if (gate.storeys > 0) hall(m, {...mid, y: at.y + high}, span, 1)
	else m.put('lamp', {...mid, y: at.y + 4.2}, Facing.Down, [0.78, 1, 0.78])
}

// Dress one wing of a contour street: banner lines, a lantern boom, and a gate between two houses where there is room.
function contourWing(
	m: Mason,
	options: WardOptions,
	wing: {
		readonly clearW: number
		readonly end: number
		readonly joints: readonly number[]
		readonly row: number
		readonly start: number
		readonly vMid: number
		readonly y: number
	}
) {
	const segLen = wing.end - wing.start
	if (segLen < 6) return
	const mid = (wing.start + wing.end) / 2
	const extras = segLen >= 18 ? [wing.start + segLen * 0.22, wing.start + segLen * 0.78] : []
	for (const pos of extras) bannerLine(m, {along: false, u: pos, v: wing.vMid, y: wing.y}, wing.clearW + 0.8)
	const joints = Array.filter(wing.joints, Number.between({maximum: wing.end - 5, minimum: wing.start + 5}))
	if (options.crown !== 'spire' && Array.isArrayNonEmpty(joints)) {
		const nearest = Array.min(
			joints,
			Order.mapInput(Number.Order, (u: number) => Math.abs(u - mid))
		)
		streetGate(m, gateOf(options), {row: wing.row, u: nearest, y: wing.y})
		return
	}
	bannerLine(m, {along: false, u: mid, v: wing.vMid, y: wing.y}, wing.clearW + 0.8)
	if (wing.row === options.rows) return
	boom(m, {
		along: false,
		dir: -1,
		long: smaller(3.2, wing.clearW * 0.65),
		u: mid + 2.2,
		v: rowAt(wing.row) + STREET,
		y: wing.y + 7.6
	})
}

// An open square between houses, placed right beside the climbing avenue at a landing turn.
function court(m: Mason, options: WardOptions, lot: Lot, row: number) {
	const y = options.y + row * options.rise * STOREY
	const v0 = rowAt(row) + STREET
	const v1 = rowAt(Number.increment(row))
	m.deck({u0: lot.u, u1: lot.u + lot.width, v0, v1, y0: y - PAVING, y1: y})
	// A parapet edges the street above so the upper terrace looks straight down into the square.
	if (options.rise > 0) {
		const n = Math.ceil(lot.width / 3.1)
		const span = lot.width / n
		const top = y + STOREY
		m.solid({u0: lot.u, u1: lot.u + lot.width, v0: v1, v1: v1 + 0.42, y0: top, y1: Number.increment(top)}, 'parapet')
		forRange(0, n, k =>
			m.put('parapet', {u: lot.u + (k + 0.5) * span, v: v1 + 0.21, y: top}, Facing.Down, [span, 1, 0.42])
		)
	}
	const half = lot.width / 2
	const middle = {u: lot.u + half, v: (v0 + v1) / 2}
	const square = new Yard(
		new Frame(
			{x: m.frame.east(middle.u, middle.v), z: m.frame.south(middle.u, middle.v)},
			{x: m.frame.vx, z: m.frame.vz}
		),
		options.key,
		m.style
	)
	occupySquare(square, y, half, options.key[0] + options.key[1] + row + Math.floor(options.key[2] / 100))
	m.take(square)
}

// What lies between houses: a paved court, or the broad climbing avenue with grand stone steps.
function between(m: Mason, options: WardOptions, lot: Lot, row: number) {
	if (lot.kind === 'court') {
		court(m, options, lot, row)
		return
	}
	const y = options.y + row * options.rise * STOREY
	const back = rowAt(Number.increment(row))
	const front = rowAt(row) + STREET
	const flights = Number.round((options.rise * STOREY) / FLIGHT.rise, 0)
	const foot = back - flights * FLIGHT.run
	m.deck({u0: lot.u, u1: lot.u + lot.width, v0: front, v1: foot, y0: y - PAVING, y1: y})
	forRange(0, flights * 10, k => {
		const v0 = foot + (k * FLIGHT.run) / 10
		m.solid(
			{
				u0: lot.u,
				u1: lot.u + lot.width,
				v0,
				v1: v0 + FLIGHT.run / 10,
				y0: y - PAVING,
				y1: y + Number.increment(k) * RISE
			},
			'flight'
		)
	})
	if (flights > 0) {
		m.put('flags', {u: lot.u + lot.width / 2, v: back - FLIGHT.run / 2, y: y - PAVING}, Facing.Down, [
			lot.width,
			FLIGHT.rise + PAVING,
			FLIGHT.run
		])
	}
	// Tile wide processional steps cleanly into ~4.4m panels so treads look proportionate.
	const tiles = larger(1, Number.round(lot.width / 4.4, 0))
	const tileWidth = lot.width / tiles
	forRange(0, flights * tiles, k => {
		const q = Math.floor(k / tiles)
		m.put(
			'flight',
			{u: lot.u + ((k % tiles) + 0.5) * tileWidth, v: foot + (q + 0.5) * FLIGHT.run, y: y + q * FLIGHT.rise},
			Facing.Down,
			[tileWidth, FLIGHT.rise, FLIGHT.run]
		)
	})
	// Rootvault avenues gain weathered vaulted ribs scaled cleanly within the avenue span.
	if (options.style === 'root' && lot.width >= 7) {
		ribSpan(m, {along: true, span: lot.width, u: lot.u + lot.width / 2, v: front + 1.8, y})
	}
}

// Streets, the retaining walls that hold them and the paving between.
function terrace(m: Mason, options: WardOptions, row: number) {
	const y = options.y + row * options.rise * STOREY
	const v = rowAt(row)
	const held = row > 0 && options.rise > 0 ? HOLD : 0
	m.deck({u0: 0, u1: options.length, v0: v + held, v1: v + STREET, y0: y - PAVING, y1: y})
	if (held === 0) return
	m.solid({u0: 0, u1: options.length, v0: v, v1: v + HOLD, y0: y - STOREY - 0.6, y1: y}, 'rampart')
	const n = Number.round(options.length / 2.8, 0)
	const width = options.length / n
	forRange(0, n, k =>
		m.put(
			m.roll() < 0.22 ? 'rampart_b' : 'rampart',
			{u: (k + 0.5) * width, v: v + HOLD / 2, y: y - STOREY},
			Facing.Down,
			[width, STOREY, HOLD]
		)
	)
}

// Towards water or a steep gorge the terraces end in a stepped stone wall, an open climbing stair,
// and an elevated lookout tongue jutting out over the drop.
function flank(m: Mason, options: WardOptions) {
	const out = options.river === 0 ? -1 : 1
	const edgeAt = options.river === 0 ? 0 : options.length
	const facing = options.river === 0 ? Facing.Back : Facing.On
	function span(from: number, to: number) {
		return {u0: edgeAt + smaller(out * from, out * to), u1: edgeAt + larger(out * from, out * to)}
	}
	const width = ROW / 5
	forRange(1, Number.increment(options.rows), row => {
		const v = rowAt(row)
		const long = row === options.rows ? STREET : ROW
		m.solid(
			{...span(0, HOLD), v0: v, v1: v + long, y0: options.y - 4.5, y1: options.y + row * options.rise * STOREY},
			'rampart'
		)
		const tiers = larger(1, row * options.rise)
		forRange(0, tiers * Number.round(long / width, 0), k => {
			const along = Math.floor(k / tiers)
			const part = m.roll() < 0.16 ? 'rampart_b' : 'rampart'
			const at = {u: edgeAt + (out * HOLD) / 2, v: v + (along + 0.5) * width, y: options.y + (k % tiers) * STOREY}
			m.put(part, at, facing, [width, STOREY, HOLD])
		})
		// A street ends in an elevated lookout stone tongue over the water with a pennant mast.
		if (row === 1 && options.rise > 0) {
			const y1 = options.y + STOREY
			const tongue = span(HOLD, HOLD + 3.6)
			m.put('span', {u: (tongue.u0 + tongue.u1) / 2, v: v + STREET / 2, y: y1 - PAVING - 3.6}, Facing.Down, [
				3.6,
				3.6,
				STREET - 0.6
			])
			m.deck({...tongue, v0: v + 0.3, v1: v + STREET - 0.3, y0: y1 - PAVING, y1})
			m.solid(
				{...span(HOLD + 2.4, HOLD + 3.6), v0: v + 0.3, v1: v + STREET - 0.3, y0: options.y - 6, y1: y1 - PAVING},
				'pier'
			)
			m.put('pier', {u: edgeAt + out * (HOLD + 3), v: v + STREET / 2, y: options.y - 6}, Facing.Down, [
				1.3,
				y1 - PAVING - (options.y - 6),
				STREET - 0.6
			])
			m.solid(
				{...span(HOLD + 3.2, HOLD + 3.6), v0: v + 0.3, v1: v + STREET - 0.3, y0: y1, y1: Number.increment(y1)},
				'parapet'
			)
			m.put('parapet', {u: edgeAt + out * (HOLD + 3.4), v: v + STREET / 2, y: y1}, facing, [STREET - 0.6, 1, 0.42])
			m.put('mast', {u: edgeAt + out * (HOLD + 2.7), v: v + 0.85, y: y1}, Facing.Down, [1.3, 10.5, 1.3])
			m.solid(
				{
					u0: edgeAt + out * (HOLD + 2.7) - 0.35,
					u1: edgeAt + out * (HOLD + 2.7) + 0.35,
					v0: v + 0.5,
					v1: v + 1.2,
					y0: y1 - 0.4,
					y1: y1 + 2.4
				},
				'mast'
			)
		}
	})
	if (options.rows < 2 || options.rise === 0) return
	const foot = rowAt(2) - 4 * FLIGHT.run
	const side = span(HOLD, HOLD + FLANK)
	forRange(0, 40, k => {
		const v0 = foot + (k * FLIGHT.run) / 10
		m.solid(
			{...side, v0, v1: v0 + FLIGHT.run / 10, y0: options.y - 3, y1: options.y + Number.increment(k) * RISE},
			'flight'
		)
	})
	const middle = (side.u0 + side.u1) / 2
	forRange(0, 4, k => {
		const v = foot + (k + 0.5) * FLIGHT.run
		m.put('flight', {u: middle, v, y: options.y + k * FLIGHT.rise}, Facing.Down, [FLANK, FLIGHT.rise, FLIGHT.run])
		forRange(0, Math.ceil(k / 2), i =>
			m.put(
				'rampart',
				{u: edgeAt + out * (HOLD + FLANK - 0.6), v, y: options.y + k * FLIGHT.rise - Number.increment(i) * STOREY},
				facing,
				[FLIGHT.run, STOREY, HOLD]
			)
		)
	})
	const landing = {...side, v0: rowAt(2), v1: rowAt(2) + 3.2}
	m.solid({...landing, y0: options.y - 3, y1: options.y + 2 * STOREY - PAVING}, 'rampart')
	m.deck({...landing, y0: options.y + 2 * STOREY - PAVING, y1: options.y + 2 * STOREY})
	forRange(0, 2, k =>
		m.put(
			'rampart',
			{u: edgeAt + out * (HOLD + FLANK - 0.6), v: rowAt(2) + 1.6, y: options.y + k * STOREY - PAVING},
			facing,
			[3.2, STOREY, HOLD]
		)
	)
	m.solid(
		{
			...span(HOLD, HOLD + FLANK),
			v0: rowAt(2) + 3.2,
			v1: rowAt(2) + 3.62,
			y0: options.y - 3,
			y1: Number.increment(options.y + 2 * STOREY)
		},
		'parapet'
	)
	forRange(0, 2, k =>
		m.put('rampart_b', {u: middle, v: rowAt(2) + 3, y: options.y + k * STOREY}, Facing.Up, [FLANK, STOREY, HOLD])
	)
	m.put('parapet', {u: middle, v: rowAt(2) + 3.41, y: options.y + 2 * STOREY}, Facing.Up, [FLANK, 1, 0.42])
}

// Distinct crown silhouettes per town archetype so no two towns share one skyline.
function crownSilhouette(
	m: Mason,
	options: WardOptions,
	at: {
		readonly crownTop: number
		readonly headWidth: number
		readonly keepU: number
		readonly keepV: number
		readonly keepWidth: number
		readonly plinthY: number
		readonly topY: number
		readonly u0: number
		readonly u1: number
		readonly uMid: number
		readonly v0: number
		readonly v1: number
	}
) {
	const leftCorner = at.u0 + 1.9
	const rightCorner = at.u1 - 1.9
	if (options.crown === 'citadel') {
		turret(m, {u: leftCorner, v: at.v1 - 2.2, y: at.plinthY}, 18, 4.4)
		turret(m, {u: rightCorner, v: at.v0 + 2.4, y: at.plinthY}, 12.5, 3.6)
		// It grows out of the eaves: higher up the roof has drawn in and it would hang beside it.
		turret(m, {u: at.keepU + at.keepWidth - 1.4, v: at.keepV + 4.1, y: at.crownTop + 3.3}, 12.4, 3.6)
	} else if (options.crown === 'spire') {
		turret(m, {u: leftCorner, v: at.v1 - 2.6, y: at.plinthY}, 21, 4.1)
		m.put('mast', {u: rightCorner, v: at.v0 + 2.2, y: at.plinthY}, Facing.Down, [1.4, 12, 1.4])
		m.solid(
			{
				u0: rightCorner - 0.35,
				u1: rightCorner + 0.35,
				v0: at.v0 + 1.85,
				v1: at.v0 + 2.55,
				y0: at.plinthY,
				y1: at.plinthY + 2.4
			},
			'mast'
		)
		turret(m, {u: at.uMid, v: at.keepV + 4.9, y: at.crownTop + 5.3}, 12.2, 3.4)
	} else if (options.crown === 'bastion') {
		// Grand summit portal at the foot of the frontal stairs, framing the ascent and keep cleanly.
		arch(m, {u: at.uMid, v: at.v0 - 0.6, y: at.topY}, Facing.Down, [larger(9.8, at.headWidth), 10.6])
		turret(m, {u: leftCorner, v: at.v0 + 2.4, y: at.plinthY}, 16, 4.2)
		turret(m, {u: rightCorner, v: at.v0 + 2.4, y: at.plinthY}, 13, 3.7)
	} else if (options.crown === 'abbey') {
		const yard = new Yard(
			new Frame(
				{x: m.frame.east(at.uMid, at.v0 + 2.6), z: m.frame.south(at.uMid, at.v0 + 2.6)},
				{x: m.frame.vx, z: m.frame.vz}
			),
			options.key,
			m.style
		)
		yard.ribs(0, at.plinthY, [-1, 1])
		m.take(yard)
		turret(m, {u: rightCorner, v: at.v1 - 2.4, y: at.plinthY}, 17, 4)
		turret(m, {u: leftCorner, v: at.v0 + 2.2, y: at.plinthY}, 11, 3.4)
	} else {
		turret(m, {u: at.uMid, v: at.keepV + 4.1, y: at.crownTop + 3.2}, 15, 5.2)
		turret(m, {u: leftCorner, v: at.v1 - 2.4, y: at.plinthY}, 13.5, 4)
		turret(m, {u: rightCorner, v: at.v1 - 2.4, y: at.plinthY}, 13.5, 4)
		m.put('mast', {u: leftCorner, v: at.v0 + 2.2, y: at.plinthY}, Facing.Down, [1.4, 11, 1.4])
		m.put('mast', {u: rightCorner, v: at.v0 + 2.2, y: at.plinthY}, Facing.Down, [1.4, 11, 1.4])
	}
}

// The one supreme summit citadel at the top of a town's landmark ward, seen from afar and framed through every gate.
// A grand centred frontal staircase climbs straight up the dressed plinth to the keep doorway and one of five crown silhouettes.
function summitKeep(m: Mason, options: WardOptions, head: Lot, standing: readonly House[]) {
	const topY = options.y + options.rows * options.rise * STOREY
	const plinthY = topY + STOREY
	const v0 = rowAt(options.rows) + STREET
	const v1 = v0 + SUMMIT
	const uMid = clamp(head.u + head.width / 2, 11.5, options.length - 11.5)
	const halfW = smaller(10.6, smaller(Number.decrement(uMid), Number.decrement(options.length - uMid)))
	const u0 = uMid - halfW
	const u1 = uMid + halfW
	const stairHalf = 2.4
	const stairV1 = v0 + 2 * FLIGHT.run

	// Raised stone plinth behind the grand frontal staircase, plus flanking wing bastions beside the stairs.
	m.solid({u0, u1, v0: stairV1, v1, y0: topY - 2.4, y1: plinthY - PAVING}, 'rampart')
	m.deck({u0, u1, v0: stairV1, v1, y0: plinthY - PAVING, y1: plinthY})
	for (const wing of [
		{a: u0, b: uMid - stairHalf},
		{a: uMid + stairHalf, b: u1}
	]) {
		const wingW = wing.b - wing.a
		if (wingW > 1.2) {
			m.solid({u0: wing.a, u1: wing.b, v0, v1: stairV1, y0: topY - 2.4, y1: plinthY - PAVING}, 'rampart')
			m.deck({u0: wing.a, u1: wing.b, v0, v1: stairV1, y0: plinthY - PAVING, y1: plinthY})
			const panels = larger(1, Number.round(wingW / 2.9, 0))
			const w = wingW / panels
			forRange(0, panels, k => {
				const u = wing.a + (k + 0.5) * w
				m.put(m.roll() < 0.25 ? 'rampart_b' : 'rampart', {u, v: v0 + 0.5, y: topY}, Facing.Down, [w, STOREY, 1])
				m.put('parapet', {u, v: v0 + 0.21, y: plinthY}, Facing.Down, [w, 1, 0.42])
			})
			m.solid({u0: wing.a, u1: wing.b, v0, v1: v0 + 0.42, y0: plinthY, y1: Number.increment(plinthY)}, 'parapet')
		}
	}
	// Back and side dressed retaining walls of the plinth.
	const backPanels = larger(2, Number.round((u1 - u0) / 2.9, 0))
	const backW = (u1 - u0) / backPanels
	forRange(0, backPanels, k =>
		m.put('rampart', {u: u0 + (k + 0.5) * backW, v: v1 - 0.5, y: topY}, Facing.Up, [backW, STOREY, 1])
	)
	const sidePanels = larger(2, Number.round(SUMMIT / 2.9, 0))
	const sideW = SUMMIT / sidePanels
	forRange(0, sidePanels, k => {
		const v = v0 + (k + 0.5) * sideW
		m.put('rampart', {u: u0 + 0.5, v, y: topY}, Facing.Back, [sideW, STOREY, 1])
		m.put('rampart', {u: u1 - 0.5, v, y: topY}, Facing.On, [sideW, STOREY, 1])
	})

	// Grand centred frontal staircase climbing straight from the top street up onto the plinth terrace.
	forRange(0, 20, k => {
		const sv0 = v0 + (k * FLIGHT.run) / 10
		m.solid(
			{
				u0: uMid - stairHalf,
				u1: uMid + stairHalf,
				v0: sv0,
				v1: sv0 + FLIGHT.run / 10,
				y0: topY - 1.2,
				y1: topY + Number.increment(k) * RISE
			},
			'flight'
		)
	})
	m.put('flags', {u: uMid, v: stairV1 - FLIGHT.run / 2, y: topY - PAVING}, Facing.Down, [
		stairHalf * 2,
		FLIGHT.rise + PAVING,
		FLIGHT.run
	])
	forRange(0, 2, k =>
		m.put('flight', {u: uMid, v: v0 + (k + 0.5) * FLIGHT.run, y: topY + k * FLIGHT.rise}, Facing.Down, [
			stairHalf * 2,
			FLIGHT.rise,
			FLIGHT.run
		])
	)

	// Main walkable summit keep tower centred behind the stair landing, with guaranteed unblocked doorway opposite stairs.
	const spec = (
		{
			abbey: {storeys: 5, top: 'crown', width: 8.2},
			bastion: {storeys: 5, top: 'crown', width: 8.2},
			citadel: {storeys: 5, top: 'crown', width: 8.2},
			spire: {storeys: 6, top: 'crown', width: 6.8},
			stronghold: {storeys: 4, top: 'hip', width: 9.2}
		} satisfies Record<Crown, {readonly storeys: number; readonly top: Top; readonly width: number}>
	)[options.crown]
	const bays = larger(2, Number.round(spec.width / 2.8, 0))
	const side = m.roll() < 0.5 ? 0 : 1
	const keepU = clamp(uMid - spec.width / 2, u0 + 0.6, u1 - spec.width - 0.6)
	const keepV = stairV1 + 1.2
	const keep: House = {
		depth: DEPTH - 0.2,
		// Keep front door clear of interior stair foot on every width (including 2-bay spires).
		door: side === 0 ? Number.decrement(bays) : 0,
		exit: -1,
		side,
		storeys: spec.storeys,
		top: spec.top,
		trade: options.crown === 'abbey' ? 'chapel' : 'home',
		u: keepU,
		v: keepV,
		width: spec.width,
		y: plinthY
	}
	const freshKeep: House = Array.some(standing, other => signature(other) === signature(keep))
		? {...keep, storeys: Number.increment(keep.storeys)}
		: keep
	raise(m, freshKeep, Function.constTrue, {openTop: Function.constFalse, pent: false})

	// Projecting timber rope booms climbing the front face and flanking the summit plinth edges.
	forRange(0, 3, k => {
		const hand = k % 2 === 0 ? -1 : 1
		boom(m, {
			along: false,
			dir: -1,
			long: 3.4,
			u: keepU + spec.width * (hand < 0 ? 0.22 : 0.78),
			v: keepV,
			y: plinthY + 6.4 + k * 4.8
		})
	})
	for (const wing of [
		{dir: -1 as const, u: u0},
		{dir: 1 as const, u: u1}
	]) {
		boom(m, {along: true, dir: wing.dir, long: 3.4, u: wing.u, v: keepV + 3.2, y: plinthY + 4.4})
	}

	crownSilhouette(m, options, {
		crownTop: plinthY + freshKeep.storeys * STOREY,
		headWidth: head.width,
		keepU,
		keepV,
		keepWidth: spec.width,
		plinthY,
		topY,
		u0,
		u1,
		uMid,
		v0,
		v1
	})
	return freshKeep
}

export type Ward = ReturnType<typeof ward> extends Generator<unknown, infer A> ? A : never
type Line = {readonly list: readonly Lot[]; readonly row: number}
// What stands on each frontage of one row: the plan of a house, or nothing where an open way or square lies.
function occupy(m: Mason, options: WardOptions, line: Line, standing: readonly House[]) {
	const homes = Array.filter(line.list, lot => lot.kind === 'house')
	const end = options.river === 0 ? 0 : Number.decrement(homes.length)
	const mill = options.river !== 'none' && line.row === 0 ? Array.get(homes, end) : Option.none<Lot>()
	const built = Array.copy(standing)
	return Array.map(line.list, (lot, i) => {
		if (lot.kind !== 'house') {
			between(m, options, lot, line.row)
			return Option.none<House>()
		}
		const prev = line.list[Number.decrement(i)]
		const next = line.list[Number.increment(i)]
		const taste = {
			flank: prev?.kind === 'alley' || next?.kind === 'alley',
			mill: Option.exists(mill, one => one === lot),
			row: line.row,
			through: i % 3 === 0
		}
		// A house unlike every one before it and most of all unlike its neighbours, if two dozen tries find one.
		const tries = Array.makeBy(24, () => design(m, options, lot, taste))
		function isFresh(one: House) {
			return !Array.some(built, other => signature(one) === signature(other))
		}
		const plan = pipe(
			Array.findFirst(tries, one => isFresh(one) && Array.every(built, other => isUnlike(one, other))),
			Option.orElse(() => Array.findFirst(tries, isFresh)),
			Option.getOrElse(() => design(m, options, lot, taste))
		)
		built[built.length] = plan
		return Option.some(plan)
	})
}

// How high the house in one place along a row stands, nothing where there is none.
function storeysAt(plans: readonly Option.Option<House>[], at: number) {
	return pipe(
		Array.get(plans, at),
		Option.flatten,
		Option.match({onNone: Function.constant(0), onSome: Struct.get('storeys')})
	)
}

type Standing = {readonly after: number; readonly before: number; readonly house: House}
function build(m: Mason, options: WardOptions, stand: Standing, row: number) {
	raise(
		m,
		stand.house,
		(facing, storey) => {
			if (facing === Facing.Back) return storey >= stand.before
			if (facing === Facing.On) return storey >= stand.after
			return facing === Facing.Down || storey > 0 || options.rise === 0
		},
		{
			openTop: facing => facing === Facing.Up && options.rise > 0,
			pent: options.crown === 'citadel' || options.crown === 'stronghold'
		}
	)
	if (stand.house.v > rowAt(row) + STREET) {
		const y = options.y + row * options.rise * STOREY
		m.deck({
			u0: stand.house.u,
			u1: stand.house.u + stand.house.width,
			v0: rowAt(row) + STREET,
			v1: stand.house.v,
			y0: y - PAVING,
			y1: y
		})
	}
}

// The lowest street (and top street on non-landmark wards) has open framing edges, never stray blocking walls.
function rim(m: Mason, options: WardOptions, ways: Ways) {
	const footWay = Array.headNonEmpty(ways)
	const headWay = Array.lastNonEmpty(ways)
	const edges = options.landmark
		? [{gapFrom: footWay.u, gapTo: footWay.u + footWay.width, row: 0, side: Facing.Down, v: 0, y: options.y}]
		: [
				{gapFrom: footWay.u, gapTo: footWay.u + footWay.width, row: 0, side: Facing.Down, v: 0, y: options.y},
				{
					gapFrom: headWay.u,
					gapTo: headWay.u + headWay.width,
					row: Number.decrement(options.rows),
					side: Facing.Up,
					v: rowAt(options.rows) + STREET,
					y: options.y + options.rows * options.rise * STOREY
				}
			]
	for (const edge of edges) {
		edgeOf(m, [options.key[0], options.key[1], options.key[2] + 37 + edge.row], {
			gapFrom: edge.gapFrom,
			gapTo: edge.gapTo,
			length: options.length,
			mode: RIM_MODE[options.crown],
			side: edge.side,
			v: edge.v,
			wet: options.river === 'none' ? -1 : options.river * options.length,
			y: edge.y - PAVING / 2
		})
	}
}

// Five distinct contour street terminations — every street closes on a strong readable landmark (never thin masts or blank sky).
type EndGate = {
	readonly depth: number
	readonly end: number
	readonly row: number
	readonly span: number
	readonly v: number
	readonly y: number
}

function crossGateEnd(m: Mason, options: WardOptions, gate: EndGate) {
	const form = gateOf(options)
	const u0 = gate.end === 0 ? -1.8 : options.length
	m.deck({
		u0,
		u1: u0 + 1.8,
		v0: gate.v - gate.span / 2,
		v1: gate.v + gate.span / 2,
		y0: gate.y - gate.depth,
		y1: gate.y
	})
	const at = {u: u0 + 0.9, v: gate.v, y: gate.y}
	if (form.passage === 0) {
		for (const side of [-0.5, 0.5]) ribSpan(m, {along: false, span: gate.span, ...at, u: at.u + side})
	} else {
		arch(m, at, gate.end === 0 ? Facing.On : Facing.Back, [gate.span, form.passage])
	}
	// What stands on it keeps outside the walls of the house at its side.
	function top(deep: number) {
		const out = larger(0.9, deep / 2)
		return {...at, u: gate.end === 0 ? -out : options.length + out, y: gate.y + form.passage}
	}
	if (form.storeys > 0) hall(m, top(3.4), gate.span + 0.8, form.storeys)
	for (const tower of form.towers) {
		turret(m, {...top(tower.wide), v: gate.v + tower.aside * gate.span}, tower.high, tower.wide)
	}
}

// How much of a street's width the wall that holds it takes.
function heldBy(options: WardOptions, row: number) {
	return row > 0 ? options.rise * HOLD : 0
}

function crossGateRow(m: Mason, options: WardOptions, row: number) {
	const y = options.y + row * options.rise * STOREY
	const inset = heldBy(options, row)
	const held = inset > 0
	const v = rowAt(row) + STREET / 2 + inset / 2
	const span = STREET - inset + (held ? 1.8 : 1.4)
	const depth = held ? STOREY + 1.8 : 2.2
	// By the water the third street lets out onto the stairs along the wall, the top one onto the bridge.
	const ends = row > 1 && options.river !== 'none' ? [1 - options.river] : [0, 1]
	for (const end of ends) {
		crossGateEnd(m, options, {depth: end === options.river ? depth + 4 : depth, end, row, span, v, y})
	}
}

// How far before the lowest street its gate stands: seen along the street it leaves the view open.
export const FORECOURT = 4

// At the bottom of the climbing avenue: frames the climb, what crosses over it and the summit keep.
function footGate(m: Mason, options: WardOptions, way: Lot, towerSide: typeof Dir.Type) {
	const mid = way.u + way.width / 2
	const high = {comb: 9.8, open: 8.8, root: 9.2, split: 9.6}[options.style] * m.roll(0.94, 1.08)
	// Before a lane it is wider than the lane, so that whoever turns around in it keeps a view.
	const width = larger(way.width, 7.4)
	const plot = {u0: mid - width / 2, u1: mid + width / 2, v0: -FORECOURT, v1: 0}
	m.deck({...plot, y0: options.y - 1.6, y1: options.y})
	m.solid({...plot, y0: options.y - 4.2, y1: options.y - 1.6}, 'rampart')
	const v = 0.9 - FORECOURT
	arch(m, {u: mid, v, y: options.y}, Facing.Up, [width, high])
	for (const side of [-1, 1]) {
		const u = mid + side * width * 0.42
		m.put('post', {u, v: v - 1.25, y: options.y}, Facing.Down, [0.28, 3.4, 0.28])
		m.put('lamp', {u, v: v - 1.4, y: options.y + 3}, Facing.Down, [0.76, 0.98, 0.76])
	}
	turret(m, {u: mid + towerSide * width * 0.34, v, y: options.y + high}, m.roll(6.2, 9.4), 3.5)
}

// Halfway up, flush with the fronts of the houses so that it never stands in the street that crosses.
function midGate(m: Mason, options: WardOptions, way: Lot, towerSide: typeof Dir.Type) {
	const at = {u: way.u + way.width / 2, v: rowAt(1) + STREET + 0.9, y: options.y + options.rise * STOREY}
	if (options.crown === 'abbey') {
		ribSpan(m, {along: true, span: way.width, ...at})
		return
	}
	const high = m.roll(8.2, 9.8)
	arch(m, at, Facing.Down, [way.width, high])
	const top = {...at, y: at.y + high}
	// Clear of the walls beside it.
	const aside = way.width / 2 - 1.65
	if (options.crown === 'bastion') {
		for (const side of [-1, 1]) turret(m, {...top, u: at.u + side * aside}, 7.6, 3.2)
	} else if (options.landmark) {
		turret(m, {...top, u: at.u - towerSide * aside}, m.roll(5.4, 7.8), 3.2)
	}
}

// The gatehouses of the climbing avenue and of the ends of the streets that cross it.
function gates(m: Mason, options: WardOptions, ways: Ways) {
	const footWay = Array.headNonEmpty(ways)
	const headWay = Array.lastNonEmpty(ways)
	const towerSide = headWay.u > footWay.u ? -1 : 1
	footGate(m, options, footWay, towerSide)
	if (options.rows >= 2 && options.crown !== 'spire') midGate(m, options, ways[1] ?? headWay, towerSide)
	// Where the avenue leaves a ward that has no keep.
	if (!options.landmark) {
		const y = options.y + options.rows * options.rise * STOREY
		const mid = headWay.u + headWay.width / 2
		const high = m.roll(7.8, 9.4)
		const v = rowAt(options.rows) + STREET
		m.deck({u0: headWay.u, u1: headWay.u + headWay.width, v0: v, v1: v + 2.2, y0: y - 1.6, y1: y})
		arch(m, {u: mid, v: v + 0.9, y}, Facing.Down, [headWay.width, high])
		turret(m, {u: mid + towerSide * headWay.width * 0.33, v: v + 0.9, y: y + high}, m.roll(5.6, 8.6), 3.4)
	}
	forRange(0, Number.increment(options.rows), row => crossGateRow(m, options, row))
}

// A bridge over the climb joins two houses: where a court lies beside it nothing would carry its end.
function spanned(options: WardOptions, way: Lot, line: Line) {
	return (
		(options.crown === 'citadel' || options.crown === 'stronghold') &&
		!Array.some(
			line.list,
			lot =>
				lot.kind === 'court' &&
				lot.u < Number.increment(way.u + way.width) &&
				lot.u + lot.width > Number.decrement(way.u)
		)
	)
}

function avenueRow(m: Mason, options: WardOptions, way: Lot, line: Line) {
	const y = options.y + line.row * options.rise * STOREY
	const midU = way.u + way.width / 2
	const frontV = rowAt(line.row) + STREET
	bannerLine(m, {along: true, u: midU, v: frontV + 1.4, y}, way.width)
	const overhead = line.row === 0 || line.row === 2
	if (overhead && options.crown === 'abbey') {
		ribSpan(m, {along: true, span: way.width, u: midU, v: frontV + 2.8, y})
	} else if (overhead && spanned(options, way, line)) {
		skyBridge(m, {along: true, u: midU, v: frontV + 2.8, y: y + 7.8}, {half: 1.9, high: 2.9, span: way.width + 0.5})
	}
	const dir: typeof Dir.Type = line.row % 2 === 0 ? 1 : -1
	boom(m, {
		along: true,
		dir,
		long: smaller(3.8, way.width * 0.44),
		u: midU - dir * (way.width / 2),
		v: frontV + 4.8,
		y: y + 8.1
	})
}

// Only spire towns lean a pine over their wide climb, halfway up.
function pine(m: Mason, options: WardOptions, way: Lot, row: number) {
	const y = options.y + row * options.rise * STOREY
	const side = (options.key[0] + options.key[1]) % 2 === 0 ? 1 : -1
	const u = way.u + way.width / 2 + side * (way.width / 2 - 1.15)
	const v = rowAt(row) + STREET + 1.15
	m.put('bent_pine_wood', {u, v, y: y - 0.1}, Facing.Down, [5, 9.6, 5])
	m.solid({u0: u - 0.8, u1: u + 0.8, v0: v - 0.8, v1: v + 0.8, y0: y - 0.4, y1: y + 0.55}, 'slab')
	m.put('flags', {u, v, y: y - 0.1}, Facing.Down, [1.6, 0.65, 1.6])
	m.solid({u0: u - 0.35, u1: u + 0.35, v0: v - 0.35, v1: v + 0.35, y0: y + 0.5, y1: y + 3.4}, 'column')
}

function contourRow(
	m: Mason,
	options: WardOptions,
	town: {readonly houses: readonly House[]; readonly lines: readonly Line[]},
	row: number
) {
	const y = options.y + row * options.rise * STOREY
	const inset = heldBy(options, row)
	const vMid = rowAt(row) + STREET / 2 + inset / 2
	const clearW = STREET - inset
	const list = town.lines[row]?.list ?? []
	const beside = Array.filter(
		[...list, ...(town.lines[Number.decrement(row)]?.list ?? [])],
		lot => lot.kind === 'alley'
	)
	const leftEnd = Array.reduce(beside, options.length, (least, lot) => smaller(least, lot.u))
	const rightEnd = Array.reduce(beside, 0, (most, lot) => larger(most, lot.u + lot.width))
	// Where two houses of this street share a wall, clear of their doors and of those the houses below let out by.
	const doors = pipe(
		town.houses,
		Array.filter(home => home.v > rowAt(row) - ROW && home.v < rowAt(row)),
		Array.map(backDoor),
		Array.getSomes
	)
	const joints = Array.flatMap(list, (lot, i) =>
		lot.kind === 'house' &&
		list[Number.decrement(i)]?.kind === 'house' &&
		Array.every(doors, door => Math.abs(door - lot.u) > 2.2)
			? [lot.u]
			: []
	)
	contourWing(m, options, {clearW, end: leftEnd - 1.5, joints, row, start: 1.5, vMid, y})
	contourWing(m, options, {clearW, end: options.length - 1.5, joints, row, start: rightEnd + 1.5, vMid, y})
}

// Pauses after every house.
export function* ward(options: WardOptions) {
	const frame = new Frame(options.at, options.uphill)
	const m = new Mason(frame, options.key, options.style)
	const town: {houses: readonly House[]} = {houses: []}
	// Give every ward wide enough a paved court right beside its turning climb.
	const courtRow = options.length < 26 ? -1 : Math.floor(options.rows / 2)
	const ways = streets(options)
	const head = Array.lastNonEmpty(ways)
	const footWay = Array.headNonEmpty(ways)
	const left = head.u > footWay.u
	const lines = Array.map(ways, (way, row) => ({list: lotsOf(m, options, way, {left, square: row === courtRow}), row}))
	forRange(0, Number.increment(options.rows), row => terrace(m, options, row))
	for (const line of lines) {
		const plans = occupy(m, options, line, town.houses)
		town.houses = Array.appendAll(town.houses, Array.getSomes(plans))
		const stands = Array.map(plans, (plan, i) =>
			Option.map(plan, house => ({
				after: storeysAt(plans, Number.increment(i)),
				before: storeysAt(plans, Number.decrement(i)),
				house
			}))
		)
		for (const stand of Array.getSomes(stands)) {
			build(m, options, stand, line.row)
			yield
		}
	}
	if (options.river !== 'none') flank(m, options)
	gates(m, options, ways)
	rim(m, options, ways)
	Array.forEach(ways, (way, row) => {
		const line = lines[row]
		if (Predicate.isNotUndefined(line)) avenueRow(m, options, way, line)
		if (options.crown === 'spire' && row === Math.floor(options.rows / 2) && way.width >= 7.2) {
			pine(m, options, way, row)
		}
	})
	forRange(0, Number.increment(options.rows), row => contourRow(m, options, {houses: town.houses, lines}, row))
	if (options.landmark) {
		const keep = summitKeep(m, options, head, town.houses)
		town.houses = Array.append(town.houses, keep)
		yield
	}
	return {
		alleys: Array.flatMap(lines, line =>
			pipe(
				line.list,
				Array.filter(lot => lot.kind === 'alley'),
				Array.map(lot => ({row: line.row, u: lot.u + lot.width / 2}))
			)
		),
		frame,
		houses: town.houses,
		options,
		solids: m.solids,
		stamps: m.stamps
	}
}

// Where a ward stands and how the land lies under it. Its houses are only built when somebody comes near.
export type Lodge = Front & {readonly landmark: boolean; readonly v: number}
// Houses that stand alone on level ground, all seen at once: no two under the same roof or, where the country knows too
// few roofs, of the same height.
export function hamlet(m: Mason, y: number, plots: readonly Lodge[]) {
	const ground = {crown: 'citadel', rise: 0, style: m.style, y} as const
	const built = Array.empty<House>()
	const houses = Array.map(plots, plot => {
		const tries = Array.makeBy(24, () => {
			const base = design(m, ground, plot, {flank: false, mill: false, row: 0, through: true})
			return {
				...base,
				depth: HAMLET,
				storeys: plot.landmark ? 5 : base.storeys,
				top: plot.landmark ? ('crown' as const) : base.top,
				v: plot.v
			}
		})
		const tops = HashSet.fromIterable(Array.map(built, Struct.get('top')))
		const heights = HashSet.fromIterable(Array.map(built, Struct.get('storeys')))
		const house = pipe(
			Array.findFirst(tries, one => !HashSet.has(tops, one.top)),
			Option.orElse(() => Array.findFirst(tries, one => !HashSet.has(heights, one.storeys))),
			Option.getOrElse(() => tries[0])
		)
		built[built.length] = house
		return house
	})
	for (const house of houses) raise(m, house, Function.constTrue, {openTop: Function.constFalse, pent: false})
}

export class Site {
	// The climb at the foot of the ward: its middle and half its width.
	readonly foot: {readonly half: number; readonly u: number}
	readonly frame: Frame
	readonly options: WardOptions
	readonly work: Errand<Ward>
	constructor(options: WardOptions) {
		this.frame = new Frame(options.at, options.uphill)
		this.work = new Errand(ward(options))
		this.options = options
		const way = Array.headNonEmpty(streets(options))
		this.foot = {half: way.width / 2, u: way.u + way.width / 2}
	}
	get ward() {
		return this.work.value
	}
	get deep() {
		return rowAt(this.options.rows) + STREET + (this.options.landmark ? SUMMIT : 0)
	}
	// Whether a circle would hide the foot gate from whoever comes up to it.
	hides(x: number, z: number, r: number) {
		if (!Number.between(this.frame.up(x, z), {maximum: 0, minimum: -34})) return false
		return Math.abs(this.frame.along(x, z) - this.foot.u) < 4 + r
	}
	// Metres outside its edges.
	beyond(x: number, z: number) {
		const u = this.frame.along(x, z)
		const v = this.frame.up(x, z)
		return larger(0, larger(larger(-u, u - this.options.length), larger(-v, v - this.deep)))
	}
}

// How far a place lies outside a ward, and the height the ward asks of it: level under each row with every step hidden
// inside its wall, a steady ramp beside it. Towards the water the wall stands on whatever is there.
export function groundOf(plan: Site, x: number, z: number) {
	const u = plan.frame.along(x, z)
	const v = plan.frame.up(x, z)
	const topStreet = rowAt(plan.options.rows) + STREET
	const deep = topStreet + (plan.options.landmark ? SUMMIT : 0)
	// The river end needs a short bank, not a discontinuity at the last ten centimetres.
	const end = plan.options.river === 1 ? u - plan.options.length : 0
	const river = plan.options.river === 0 ? -u : end
	const beside = larger(river * (FADE / 4), larger(0, larger(-u, u - plan.options.length)))
	// The court before the foot gate lies level too, so that no bank stands in the gate.
	const aside = Math.abs(u - plan.foot.u) - larger(plan.foot.half, 3.7)
	const apron = v < 0 ? (FORECOURT + 2) * (1 - smooth(aside, 1, 5)) : 0
	const away = larger(beside, larger(0, larger(-v - apron, v - deep)))
	const rawRow = smaller(plan.options.rows, larger(0, Math.floor((v - HOLD + 0.1) / ROW)))
	const plinth = plan.options.landmark && v > topStreet + 2 * FLIGHT.run + 0.1 ? STOREY : 0
	const level = plan.options.y + rawRow * plan.options.rise * STOREY + plinth - PAVING / 2
	const ramp =
		plan.options.y +
		smaller(plan.options.rows, larger(0, (v - STREET / 2) / ROW)) * plan.options.rise * STOREY +
		(plan.options.landmark ? smooth(v, topStreet, topStreet + 6.4) * STOREY : 0) -
		PAVING / 2
	return {away, bed: lerp(level, ramp, smooth(beside, 0.4, 4))}
}

// The land gives way to its wards within a few steps of each. Between two of them the ground runs from one to the other.
export function grade(
	wards: readonly Site[],
	x: number,
	z: number,
	ground: {readonly bed: number; readonly water: number}
) {
	const sum = {all: 0, bed: 0, near: Infinity}
	for (const plan of wards) {
		const here = groundOf(plan, x, z)
		if (here.away < FADE) {
			const weight = (1 - smooth(here.away, 2, FADE)) / (here.away + 0.01) ** 2
			sum.all += weight
			sum.bed += weight * here.bed
			sum.near = smaller(sum.near, here.away)
		}
	}
	if (sum.all === 0) return ground
	const bed = lerp(sum.bed / sum.all, ground.bed, smooth(sum.near, 2, FADE))
	return {bed, water: lerp(smaller(ground.water, Number.decrement(bed)), ground.water, smooth(sum.near, 6, FADE))}
}
