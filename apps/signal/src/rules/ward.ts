// A ward climbs a slope: streets along the contour, one storey apart, and a row of houses standing between each two. A
// house that opens onto both is a way up; so is every alley.
import {Array, Function, HashSet, Number, Option, Schema, Struct, pipe} from 'effect'

import {edgeOf} from './edges.ts'
import {Errand} from './errand.ts'
import {RISE, STOREY, raise} from './house.ts'
import type {House, Top} from './house.ts'
import {Facing, Frame, Mason, Style} from './mason.ts'
import {forRange, larger, lerp, smaller, smooth} from './math.ts'
import type {Trade} from './rooms.ts'
import {occupySquare} from './squares.ts'
import {Yard} from './yard.ts'

const DEPTH = 10
// The wall that holds the next street up; its top is that street's edge and hides the step in the ground.
const HOLD = 1.2
const ALLEY = 2.8
const PAVING = 0.34
const FLANK = 2.4
// Snow slides off a steep roof; in the wood hardly one is whole.
const TOPS: Readonly<Record<Style, readonly [Top, ...Top[]]>> = {
	comb: ['long', 'gable', 'long'],
	root: ['ruin', 'broken', 'ruin', 'long', 'broken'],
	split: ['gable', 'long', 'gable', 'hip', 'long', 'ruin', 'broken']
}
const FLATS: Readonly<Record<Style, number>> = {comb: 0, root: 0.3, split: 0.5}
const TRADES: readonly [Trade, ...Trade[]] = ['home', 'store', 'forge', 'weaver', 'bakery', 'tavern', 'chapel', 'home']
const FADE = 18
export const STREET = 4.2
// How deep a house is that stands alone.
export const HAMLET = 9.4
const ROW = STREET + DEPTH
const FLIGHT = {rise: 10 * RISE, run: 3.2}

export type Rise = typeof Rise.Type
export const Rise = Schema.Literals([0, 1])
const River = Schema.Literals([0, 1, 'none'])
const Use = Schema.Literals(['alley', 'court', 'house', 'ruin'])
export type WardOptions = typeof WardOptions.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- The builder and terrain workers exchange plain lots by structured clone.
export const WardOptions = Schema.Struct({
	at: Schema.Struct({x: Schema.Finite, z: Schema.Finite}),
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

// Every row has its alley, never above the one below it, so the way up winds through the ward.
function lotsOf(m: Mason, options: WardOptions, line: {readonly row: number; readonly square: boolean}) {
	const early = (line.row + options.key[1]) % 2 === 0
	const share = early ? m.roll(0.24, 0.36) : m.roll(0.64, 0.76)
	const way = {kind: 'alley', u: options.length * share - ALLEY / 2, width: ALLEY} satisfies Lot
	const end = way.u + ALLEY
	if (!line.square) return [...frontages(m, 0, way.u), way, ...frontages(m, end, options.length)]
	const wide = m.roll(10.5, 13)
	if (early) {
		return [
			...frontages(m, 0, way.u),
			way,
			{kind: 'court', u: end, width: wide} satisfies Lot,
			...frontages(m, end + wide, options.length)
		]
	}
	const before = way.u - wide
	return [
		...frontages(m, 0, before),
		{kind: 'court', u: before, width: wide} satisfies Lot,
		way,
		...frontages(m, end, options.length)
	]
}

// A house lets out onto the street above, on level ground onto the one behind, a flat-roofed one by its roof.
function exitOf(options: {readonly rise: Rise}, roof: {readonly flat: boolean}) {
	if (options.rise === 0) return 0
	return roof.flat ? -1 : 1
}

type Taste = {readonly landmark: boolean; readonly mill: boolean; readonly row: number; readonly through: boolean}
type Ground = {readonly rise: Rise; readonly style: Style; readonly y: number}
function design(m: Mason, options: Ground, lot: Front, taste: Taste) {
	const setback = m.roll() < 0.4 ? m.roll(0.25, 0.5) : 0
	const flat = !taste.landmark && !taste.through && m.roll() < FLATS[options.style]
	const side = m.roll() < 0.5 ? 0 : 1
	const tall = flat ? 1 : 2 + Math.floor(m.roll(0, 1.55))
	const bays = larger(2, Number.round(lot.width / 2.8, 0))
	const ordinary = flat ? 'flat' : m.pick(TOPS[options.style])
	return {
		depth: DEPTH - setback,
		// The street door never opens against the foot of the stairs.
		door: Number.increment(Math.floor(m.roll(0, Number.decrement(bays)))) - side,
		exit: exitOf(options, {flat}),
		side,
		storeys: taste.landmark ? 5 : tall,
		top: taste.landmark ? 'crown' : ordinary,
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

// An open square between houses.
function court(m: Mason, options: WardOptions, lot: Lot, row: number) {
	const y = options.y + row * options.rise * STOREY
	const v0 = rowAt(row) + STREET
	const v1 = rowAt(Number.increment(row))
	m.deck({u0: lot.u, u1: lot.u + lot.width, v0, v1, y0: y - PAVING, y1: y})
	// A parapet edges the street above.
	if (options.rise > 0) {
		const n = Math.ceil((lot.u + lot.width - lot.u) / 3.1)
		const span = (lot.u + lot.width - lot.u) / n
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
	occupySquare(square, y, half, options.key[0] + options.key[1] + Math.floor(options.key[2] / 100))
	m.take(square)
}

// What lies between houses: a court, or an alley that climbs to the next street.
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
	forRange(0, flights, k => {
		m.put('flight', {u: lot.u + lot.width / 2, v: foot + (k + 0.5) * FLIGHT.run, y: y + k * FLIGHT.rise}, Facing.Down, [
			lot.width,
			FLIGHT.rise,
			FLIGHT.run
		])
	})
}

// Streets, the walls that hold them and the paving between.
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

// Towards the water the terraces end in one stepped wall. A long open stair climbs it to the third street.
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
			{...span(0, HOLD), v0: v, v1: v + long, y0: Number.decrement(options.y), y1: options.y + row * STOREY},
			'rampart'
		)
		forRange(0, row * Number.round(long / width, 0), k => {
			const along = Math.floor(k / row)
			const part = m.roll() < 0.16 ? 'rampart_b' : 'rampart'
			const at = {u: edgeAt + (out * HOLD) / 2, v: v + (along + 0.5) * width, y: options.y + (k % row) * STOREY}
			m.put(part, at, facing, [width, STOREY, HOLD])
		})
		// A street ends in a view, or in the stair.
		if (row === 1) {
			m.solid(
				{
					...span(HOLD - 0.42, HOLD),
					v0: v,
					v1: v + STREET,
					y0: options.y + STOREY,
					y1: Number.increment(options.y + STOREY)
				},
				'parapet'
			)
			forRange(0, 2, k =>
				m.put(
					'parapet',
					{u: edgeAt + out * (HOLD - 0.21), v: v + (k + 0.5) * 2.1, y: options.y + STOREY},
					facing,
					[2.1, 1, 0.42]
				)
			)
		}
	})
	const foot = rowAt(2) - 4 * FLIGHT.run
	const side = span(HOLD, HOLD + FLANK)
	forRange(0, 40, k => {
		const v0 = foot + (k * FLIGHT.run) / 10
		m.solid(
			{
				...side,
				v0,
				v1: v0 + FLIGHT.run / 10,
				y0: Number.decrement(options.y),
				y1: options.y + Number.increment(k) * RISE
			},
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
	const landing = {...side, v0: rowAt(2), v1: rowAt(2) + 3}
	m.solid({...landing, y0: Number.decrement(options.y), y1: options.y + 2 * STOREY - PAVING}, 'rampart')
	m.deck({...landing, y0: options.y + 2 * STOREY - PAVING, y1: options.y + 2 * STOREY})
	forRange(0, 2, k =>
		m.put(
			'rampart',
			{u: edgeAt + out * (HOLD + FLANK - 0.6), v: rowAt(2) + 1.5, y: options.y + k * STOREY - PAVING},
			facing,
			[3, STOREY, HOLD]
		)
	)
	m.solid(
		{
			...span(HOLD, HOLD + FLANK),
			v0: rowAt(2) + 3,
			v1: rowAt(2) + 3.42,
			y0: Number.decrement(options.y),
			y1: Number.increment(options.y + 2 * STOREY)
		},
		'parapet'
	)
	forRange(0, 2, k =>
		m.put('rampart_b', {u: middle, v: rowAt(2) + 2.8, y: options.y + k * STOREY}, Facing.Up, [FLANK, STOREY, HOLD])
	)
	m.put('parapet', {u: middle, v: rowAt(2) + 3.21, y: options.y + 2 * STOREY}, Facing.Up, [FLANK, 1, 0.42])
}

// Over the end of the lowest street where the road comes in.
function gate(m: Mason, options: WardOptions) {
	const u = m.roll() < 0.5 ? -0.89 : options.length + 0.89
	const v = STREET / 2
	const y = options.y - PAVING / 2
	const side = {u0: u - 0.9, u1: u + 0.9}
	m.put('gate', {u, v, y}, Facing.On, [5.6, 6.8, 1.8])
	m.solid({...side, v0: v - 2.8, v1: v - 1.5, y0: Number.decrement(y), y1: y + 6.8}, 'rampart')
	m.solid({...side, v0: v + 1.5, v1: v + 2.8, y0: Number.decrement(y), y1: y + 6.8}, 'rampart')
	m.solid({...side, v0: v - 1.5, v1: v + 1.5, y0: y + 4.2, y1: y + 6.8}, 'rampart')
}

export type Ward = ReturnType<typeof ward> extends Generator<unknown, infer A> ? A : never
type Line = {readonly list: readonly Lot[]; readonly row: number}
// What stands on each frontage of one row: the plan of a house, or nothing where an open way or square lies.
function occupy(m: Mason, options: WardOptions, line: Line, standing: readonly House[]) {
	const homes = Array.filter(line.list, lot => lot.kind === 'house')
	// A tower wants a plot no wider than its own lantern can span; it stands in the middle row, where two streets see it.
	const tower =
		options.landmark && line.row === Math.floor(options.rows / 2)
			? Array.reduce(homes, Option.none<Lot>(), (best, lot) =>
					lot.width < 8.2 && !Option.exists(best, one => lot.width >= one.width) ? Option.some(lot) : best
				)
			: Option.none<Lot>()
	const end = options.river === 0 ? 0 : Number.decrement(homes.length)
	const mill = options.river !== 'none' && line.row === 0 ? Array.get(homes, end) : Option.none<Lot>()
	const built = Array.copy(standing)
	return Array.map(line.list, (lot, i) => {
		if (lot.kind !== 'house') {
			between(m, options, lot, line.row)
			return Option.none<House>()
		}
		const taste = {
			landmark: Option.exists(tower, one => one === lot),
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
		facing => facing === Facing.Up && options.rise > 0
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

// The lowest and the highest street have houses on one side only.
function rim(m: Mason, options: WardOptions, alleys: readonly {readonly row: number; readonly u: number}[]) {
	const top = {side: Facing.Up, v: rowAt(options.rows) + STREET, y: options.y + options.rows * options.rise * STOREY}
	for (const edge of [{side: Facing.Down, v: 0, y: options.y}, top]) {
		const row = edge === top ? Number.decrement(options.rows) : 0
		const alley = pipe(
			alleys,
			Array.findFirst(one => one.row === row),
			Option.match({onNone: Function.constant(options.length / 2), onSome: Struct.get('u')})
		)
		edgeOf(m, [options.key[0], options.key[1], options.key[2] + 37 + row], {
			...edge,
			alley,
			length: options.length,
			wet: options.river === 'none' ? -1 : options.river * options.length,
			// Outside the last paving slab the graded bank is half a slab lower.
			y: edge.y - PAVING / 2
		})
	}
}

// Pauses after every house.
export function* ward(options: WardOptions) {
	const frame = new Frame(options.at, options.uphill)
	const m = new Mason(frame, options.key, options.style)
	const town: {houses: readonly House[]} = {houses: []}
	// A short ward has no room to spare for a square.
	const courtRow = options.length < 34 ? -1 : Math.floor(m.roll(0, options.rows))
	const lines = Array.makeBy(options.rows, row => ({list: lotsOf(m, options, {row, square: row === courtRow}), row}))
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
	else if (options.rows > 1) gate(m, options)
	const alleys = Array.flatMap(lines, line =>
		pipe(
			line.list,
			Array.filter(lot => lot.kind === 'alley'),
			Array.map(lot => ({row: line.row, u: lot.u + lot.width / 2}))
		)
	)
	rim(m, options, alleys)
	return {alleys, frame, houses: town.houses, options, solids: m.solids, stamps: m.stamps}
}

// Where a ward stands and how the land lies under it. Its houses are only built when somebody comes near.
export type Lodge = Front & {readonly landmark: boolean; readonly v: number}
// Houses that stand alone on level ground, all seen at once: no two under the same roof or, where the country knows too
// few roofs, of the same height.
export function hamlet(m: Mason, y: number, plots: readonly Lodge[]) {
	const ground = {rise: 0, style: m.style, y} as const
	const built = Array.empty<House>()
	const houses = Array.map(plots, plot => {
		const tries = Array.makeBy(24, () => ({
			...design(m, ground, plot, {landmark: plot.landmark, mill: false, row: 0, through: true}),
			depth: HAMLET,
			v: plot.v
		}))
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
	for (const house of houses) raise(m, house, Function.constTrue, Function.constFalse)
}

export class Site {
	readonly frame: Frame
	readonly options: WardOptions
	readonly work: Errand<Ward>
	constructor(options: WardOptions) {
		this.frame = new Frame(options.at, options.uphill)
		this.work = new Errand(ward(options))
		this.options = options
	}
	get ward() {
		return this.work.value
	}
	get deep() {
		return rowAt(this.options.rows) + STREET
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
	// The river end needs a short bank, not a discontinuity at the last ten centimetres.
	const end = plan.options.river === 1 ? u - plan.options.length : 0
	const river = plan.options.river === 0 ? -u : end
	const beside = larger(river * (FADE / 4), larger(0, larger(-u, u - plan.options.length)))
	const away = larger(beside, larger(0, larger(-v, v - rowAt(plan.options.rows) - STREET)))
	const level =
		plan.options.y +
		smaller(plan.options.rows, larger(0, Math.floor((v - HOLD + 0.1) / ROW))) * plan.options.rise * STOREY -
		PAVING / 2
	const ramp =
		plan.options.y +
		smaller(plan.options.rows, larger(0, (v - STREET / 2) / ROW)) * plan.options.rise * STOREY -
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
			const weight = (1 - smooth(here.away, 2, FADE)) / (here.away + 0.05) ** 2
			sum.all += weight
			sum.bed += weight * here.bed
			sum.near = smaller(sum.near, here.away)
		}
	}
	if (sum.all === 0) return ground
	const bed = lerp(sum.bed / sum.all, ground.bed, smooth(sum.near, 2, FADE))
	return {bed, water: lerp(smaller(ground.water, Number.decrement(bed)), ground.water, smooth(sum.near, 6, FADE))}
}
