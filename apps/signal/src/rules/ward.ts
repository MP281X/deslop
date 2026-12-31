// A ward climbs a slope: streets along the contour, one storey apart, and a row of houses standing between each two. A
// house that opens onto both is a way up; so is every alley.
import {Array, Number, Predicate} from 'effect'

import {FLOOR, RISE, STOREY, raise} from './house.ts'
import type {House, Top, Trade} from './house.ts'
import {Facing, Frame, Mason} from './mason.ts'
import {forRange, larger, lerp, smaller, smooth} from './math.ts'

export const STREET = 4.2
const DEPTH = 10
const ROW = STREET + DEPTH
// The wall that holds the next street up; its top is that street's edge and hides the step in the ground.
const HOLD = 1.2
const ALLEY = 2.8
const PAVING = 0.34
const FLANK = 2.4
const FLIGHT = {rise: 10 * RISE, run: 3.2}

export type WardOptions = {
	readonly at: {readonly x: number; readonly z: number}
	readonly key: readonly [number, number, number]
	readonly length: number
	// The end of the ward that the water runs past: 0 or 1.
	readonly river: 0 | 1
	readonly rows: number
	readonly uphill: {readonly x: number; readonly z: number}
	readonly y: number
}
type Lot = {readonly kind: 'alley' | 'court' | 'house' | 'ruin'; readonly u: number; readonly width: number}

export function rowAt(k: number) {
	return k * ROW
}

// Cut a stretch of street into frontages of five and a half to ten metres, leaving nothing over.
function frontages(m: Mason, from: number, to: number): Lot[] {
	const left = to - from
	if (left < 5.6) return []
	const n = larger(1, Math.floor(left / 7.4))
	const shares = Array.makeBy(n, () => m.roll(0.84, 1.16))
	const all = Array.reduce(shares, 0, (sum, one) => sum + one)
	const at = {u: from}
	return Array.map(shares, share => {
		const width = (left * share) / all
		const lot: Lot = {kind: 'house', u: at.u, width}
		at.u += width
		return lot
	})
}

// Every row has its alley, never above the one below it, so the way up winds through the ward.
function lots(m: Mason, options: WardOptions, row: number, court: boolean): readonly Lot[] {
	const early = (row + options.key[1]) % 2 === 0
	const share = early ? m.roll(0.24, 0.36) : m.roll(0.64, 0.76)
	const alley: Lot = {kind: 'alley', u: options.length * share - ALLEY / 2, width: ALLEY}
	const end = alley.u + ALLEY
	if (!court) return [...frontages(m, 0, alley.u), alley, ...frontages(m, end, options.length)]
	const wide = m.roll(10.5, 13)
	if (early) {
		return [...frontages(m, 0, alley.u), alley, {kind: 'court', u: end, width: wide}, ...frontages(m, end + wide, options.length)]
	}
	const before = alley.u - wide
	return [...frontages(m, 0, before), {kind: 'court', u: before, width: wide}, alley, ...frontages(m, end, options.length)]
}

const TOPS: readonly [Top, ...Top[]] = ['gable', 'long', 'gable', 'hip', 'long']
const TRADES: readonly [Trade, ...Trade[]] = ['home', 'store', 'forge', 'weaver', 'bakery', 'home']

type Taste = {readonly landmark: boolean; readonly mill: boolean; readonly through: boolean}
function design(m: Mason, options: WardOptions, lot: Lot, row: number, taste: Taste): House {
	const setback = m.roll() < 0.4 ? m.roll(0.25, 0.5) : 0
	const flat = !taste.landmark && !taste.through && m.roll() < 0.5
	const side = m.roll() < 0.5 ? 0 : 1
	const tall = flat ? 1 : 2 + Math.floor(m.roll(0, 1.55))
	const bays = larger(2, Number.round(lot.width / 2.8, 0))
	const ordinary = flat ? 'flat' : m.pick(TOPS)
	return {
		depth: DEPTH - setback,
		// The street door never opens against the foot of the stairs.
		door: Math.floor(m.roll(0, Number.decrement(bays))) + (side === 0 ? 1 : 0),
		exit: flat ? 0 : 1,
		side,
		storeys: taste.landmark ? 5 : tall,
		top: taste.landmark ? 'crown' : ordinary,
		trade: taste.mill ? 'mill' : m.pick(TRADES),
		u: lot.u,
		v: rowAt(row) + STREET + setback,
		width: lot.width,
		y: options.y + row * STOREY
	}
}

// What a passer-by tells two houses apart by.
export function signature(h: House) {
	const bays = Number.round(h.width / 2.8, 0)
	return `${bays}:${h.storeys}:${h.top}:${h.door}:${h.exit}:${h.depth > 9.99 ? 0 : 1}`
}

function alley(m: Mason, lot: Lot, row: number, y: number) {
	const back = rowAt(Number.increment(row))
	const front = rowAt(row) + STREET
	const flights = Number.round(STOREY / FLIGHT.rise, 0)
	const foot = back - flights * FLIGHT.run
	m.deck({u0: lot.u, u1: lot.u + lot.width, v0: front, v1: foot, y0: y - PAVING, y1: y})
	forRange(0, flights * 10, k => {
		const v0 = foot + (k * FLIGHT.run) / 10
		m.solid(
			{u0: lot.u, u1: lot.u + lot.width, v0, v1: v0 + FLIGHT.run / 10, y0: y - PAVING, y1: y + Number.increment(k) * RISE},
			'flight'
		)
	})
	forRange(0, flights, k => {
		m.put(
			'flight',
			{u: lot.u + lot.width / 2, v: foot + (k + 0.5) * FLIGHT.run, y: y + k * FLIGHT.rise},
			Facing.Down,
			[lot.width, FLIGHT.rise, FLIGHT.run]
		)
	})
}

function edge(m: Mason, u0: number, u1: number, v: number, y: number) {
	const n = Math.ceil((u1 - u0) / 3.1)
	const width = (u1 - u0) / n
	m.solid({u0, u1, v0: v, v1: v + 0.42, y0: y, y1: Number.increment(y)}, 'parapet')
	forRange(0, n, k => m.put('parapet', {u: u0 + (k + 0.5) * width, v: v + 0.21, y}, Facing.Down, [width, 1, 0.42]))
}

// An open square between houses: water in the middle of one, a guardian or a market in another.
function court(m: Mason, lot: Lot, row: number, y: number) {
	const v0 = rowAt(row) + STREET
	const v1 = rowAt(Number.increment(row))
	m.deck({u0: lot.u, u1: lot.u + lot.width, v0, v1, y0: y - PAVING, y1: y})
	edge(m, lot.u, lot.u + lot.width, v1, y + STOREY)
	const u = lot.u + lot.width / 2
	const v = v1 - 2
	m.put('statue', {u, v, y}, Facing.Down, [1.2, 3.1, 1.2])
	m.solid({u0: u - 0.6, u1: u + 0.6, v0: v - 0.6, v1: v + 0.6, y0: y, y1: y + 3.1}, 'statue')
	const w = lot.u + 2.3
	m.put('basin', {u: w, v: v1 - 2.2, y}, Facing.Down, [2.4, 1.1, 2.4])
	m.solid({u0: w - 1.2, u1: w + 1.2, v0: v1 - 3.4, v1: v1 - 1, y0: y, y1: y + 1.1}, 'basin')
	m.put('awning', {u: lot.u + lot.width - 1.5, v: v1 - 1.4, y: y + 2.1}, Facing.Down, [2.8, 1, 2.2])
}

// Streets, the walls that hold them and the paving between.
function terrace(m: Mason, options: WardOptions, row: number) {
	const y = options.y + row * STOREY
	const v = rowAt(row)
	const held = row > 0 ? HOLD : 0
	m.deck({u0: 0, u1: options.length, v0: v + held, v1: v + STREET, y0: y - PAVING, y1: y})
	if (row === 0) return
	m.solid({u0: 0, u1: options.length, v0: v, v1: v + HOLD, y0: y - STOREY - 0.6, y1: y}, 'rampart')
	const n = Number.round(options.length / 2.8, 0)
	const width = options.length / n
	forRange(0, n, k =>
		m.put(m.roll() < 0.22 ? 'rampart_b' : 'rampart', {u: (k + 0.5) * width, v: v + HOLD / 2, y: y - STOREY}, Facing.Down, [
			width,
			STOREY,
			HOLD
		])
	)
}

// Towards the water the terraces end in one stepped wall. A long open stair climbs it to the third street.
function flank(m: Mason, options: WardOptions) {
	const {length, river, y} = options
	const out = river === 0 ? -1 : 1
	const edgeAt = river === 0 ? 0 : length
	const facing = river === 0 ? Facing.Back : Facing.On
	function span(from: number, to: number) {
		return {u0: edgeAt + smaller(out * from, out * to), u1: edgeAt + larger(out * from, out * to)}
	}
	const n = 5
	const width = ROW / n
	forRange(1, Number.increment(options.rows), row => {
		const v = rowAt(row)
		const long = row === options.rows ? STREET : ROW
		m.solid({...span(0, HOLD), v0: v, v1: v + long, y0: y - 1, y1: y + row * STOREY}, 'rampart')
		forRange(0, row * Number.round(long / width, 0), k => {
			const along = Math.floor(k / row)
			const part = m.roll() < 0.16 ? 'rampart_b' : 'rampart'
			const at = {u: edgeAt + (out * HOLD) / 2, v: v + (along + 0.5) * width, y: y + (k % row) * STOREY}
			m.put(part, at, facing, [width, STOREY, HOLD])
		})
		// A street ends in a view, or in the stair.
		if (row === 1) {
			m.solid({...span(HOLD - 0.42, HOLD), v0: v, v1: v + STREET, y0: y + STOREY, y1: Number.increment(y + STOREY)}, 'parapet')
			forRange(0, 2, k =>
				m.put('parapet', {u: edgeAt + out * (HOLD - 0.21), v: v + (k + 0.5) * 2.1, y: y + STOREY}, facing, [2.1, 1, 0.42])
			)
		}
	})
	const foot = rowAt(2) - 4 * FLIGHT.run
	const side = span(HOLD, HOLD + FLANK)
	forRange(0, 40, k => {
		const v0 = foot + (k * FLIGHT.run) / 10
		m.solid({...side, v0, v1: v0 + FLIGHT.run / 10, y0: y - 1, y1: y + Number.increment(k) * RISE}, 'flight')
	})
	const middle = (side.u0 + side.u1) / 2
	forRange(0, 4, k => {
		const v = foot + (k + 0.5) * FLIGHT.run
		m.put('flight', {u: middle, v, y: y + k * FLIGHT.rise}, Facing.Down, [FLANK, FLIGHT.rise, FLIGHT.run])
		forRange(0, Math.ceil(k / 2), i =>
			m.put('rampart', {u: edgeAt + out * (HOLD + FLANK - 0.6), v, y: y + k * FLIGHT.rise - Number.increment(i) * STOREY}, facing, [
				FLIGHT.run,
				STOREY,
				HOLD
			])
		)
	})
	const landing = {...side, v0: rowAt(2), v1: rowAt(2) + 3}
	m.solid({...landing, y0: y - 1, y1: y + 2 * STOREY - PAVING}, 'rampart')
	m.deck({...landing, y0: y + 2 * STOREY - PAVING, y1: y + 2 * STOREY})
	forRange(0, 2, k =>
		m.put('rampart', {u: edgeAt + out * (HOLD + FLANK - 0.6), v: rowAt(2) + 1.5, y: y + k * STOREY - PAVING}, facing, [3, STOREY, HOLD])
	)
	m.solid({...span(HOLD, HOLD + FLANK), v0: rowAt(2) + 3, v1: rowAt(2) + 3.42, y0: y - 1, y1: y + 2 * STOREY + 1}, 'parapet')
	forRange(0, 2, k => m.put('rampart_b', {u: middle, v: rowAt(2) + 2.8, y: y + k * STOREY}, Facing.Up, [FLANK, STOREY, HOLD]))
	m.put('parapet', {u: middle, v: rowAt(2) + 3.21, y: y + 2 * STOREY}, Facing.Up, [FLANK, 1, 0.42])
}

export type Ward = ReturnType<typeof ward>

export function ward(options: WardOptions) {
	const frame = new Frame(options.at, options.uphill)
	const m = new Mason(frame, options.key)
	const houses = Array.empty<House>()
	const alleys = Array.empty<{readonly row: number; readonly u: number}>()
	const seen = new Set<string>()
	const courtRow = Math.floor(m.roll(0, options.rows))
	const rows = Array.makeBy(options.rows, row => lots(m, options, row, row === courtRow))
	// The tower stands where two streets see it: at the end of the middle row away from the water.
	const towerRow = Math.floor(options.rows / 2)
	forRange(0, Number.increment(options.rows), row => terrace(m, options, row))
	Array.forEach(rows, (list, row) => {
		const y = options.y + row * STOREY
		const homes = Array.filter(list, lot => lot.kind === 'house')
		const tower = row === towerRow ? homes[options.river === 0 ? homes.length - 1 : 0] : undefined
		const mill = row === 0 ? homes[options.river === 0 ? 0 : homes.length - 1] : undefined
		const plans = Array.map(list, (lot, i) => {
			if (lot.kind === 'alley') {
				alley(m, lot, row, y)
				alleys[alleys.length] = {row, u: lot.u + lot.width / 2}
				return undefined
			}
			if (lot.kind === 'court') {
				court(m, lot, row, y)
				return undefined
			}
			return unlike(m, options, lot, row, {landmark: lot === tower, mill: lot === mill, through: i % 3 === 0}, seen)
		})
		Array.forEach(plans, (plan, i) => {
			if (Predicate.isUndefined(plan)) return
			houses[houses.length] = plan
			const before = plans[i - 1]
			const after = plans[i + 1]
			raise(
				m,
				plan,
				(facing, storey) => {
					if (facing === Facing.Back) return storey >= (before?.storeys ?? 0)
					if (facing === Facing.On) return storey >= (after?.storeys ?? 0)
					return facing === Facing.Down || storey > 0
				},
				facing => facing === Facing.Up
			)
			if (plan.v > rowAt(row) + STREET) {
				m.deck({u0: plan.u, u1: plan.u + plan.width, v0: rowAt(row) + STREET, v1: plan.v, y0: y - PAVING, y1: y})
			}
		})
	})
	flank(m, options)
	return {alleys, frame, houses, options, solids: m.solids, stamps: m.stamps}
}

function unlike(m: Mason, options: WardOptions, lot: Lot, row: number, taste: Taste, seen: Set<string>) {
	const tries = Array.makeBy(12, () => design(m, options, lot, row, taste))
	const fresh = Array.findFirst(tries, one => !seen.has(signature(one)))
	const plan = fresh._tag === 'Some' ? fresh.value : design(m, options, lot, row, taste)
	seen.add(signature(plan))
	return plan
}

// The ground under a ward: level under each row with every step hidden inside its wall, a steady ramp on the landward
// side, the old hillside beyond. Towards the water the wall stands on whatever is there.
export function graded(plan: Pick<Ward, 'frame' | 'options'>, x: number, z: number, ground: {bed: number; water: number}) {
	const {length, river, rows, y} = plan.options
	const u = plan.frame.along(x, z)
	const v = plan.frame.up(x, z)
	const landward = river === 0 ? u - length : -u
	const waterward = river === 0 ? -u : u - length
	const deep = rowAt(rows) + STREET
	if (waterward > 0.1) return
	const beside = larger(0, landward)
	const away = larger(beside, larger(0, larger(-v, v - deep)))
	if (away >= 18) return
	const row = smaller(rows, larger(0, Math.floor((v - HOLD + 0.1) / ROW)))
	const level = y + row * STOREY - PAVING / 2
	const ramp = y + smaller(rows, larger(0, (v - STREET / 2) / ROW)) * STOREY - PAVING / 2
	ground.bed = lerp(lerp(level, ramp, smooth(beside, 0.4, 4)), ground.bed, smooth(away, 2, 18))
	ground.water = lerp(smaller(ground.water, Number.decrement(ground.bed)), ground.water, smooth(away, 6, 18))
}
