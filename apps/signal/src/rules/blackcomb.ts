// Slate mountains under one wind. Ridges stand across it, steep and ribbed towards it, long and snowed under behind it;
// water has cut the slopes on a coarse grid, prepared once for each stretch and the same from whichever side one comes.
import {Array, Number, Option, Predicate, Struct, pipe} from 'effect'

import {climateAt} from './climate.ts'
import {Errand, finish} from './errand.ts'
import {exactCos, exactHypot, exactSin} from './exact.ts'
import {clamp, f32, f64, forRange, larger, lerp, smaller, smooth} from './math.ts'
import {FIELD, noise, REALM, scatter, survey} from './survey.ts'
import type {Soil} from './survey.ts'

const NOTCH = 84
// tan(33°): what a snow slope is cut back to wherever feet must go.
const REPOSE = 0.6
const WIND = {seed: 0 / 0, x: 0, z: 0}
const CELL = 3.2
const CORE = 96
const BAND = 12.8
const EIGHT = [0, 1, 2, 3, 4, 5, 6, 7]
const QUARTERS = [0, 1, 2, 3]
const POUR = {deepest: 0, shares: 0}
const MOST = {h: 0}
const ROWS = 4096
const WORN = {carve: 0, lift: 0}
const MADE = {bed: 0, snow: 0}
const NONE = {bed: 0, snow: 0}
const HOLLOW = {bed: 0, snow: 0}
// The bowl: its level floor, how far behind the crest its middle lies, and where the last trace of it ends.
const FLOOR = 24
const BEHIND = 36
const FAR = 62
// tan(27°)
const WAY = 0.5
const WALL = 2.2

// From one ridge to the next, and how far a window sees beyond its own middle.
const SPAN = 132
const REACH = CORE / 2 + BAND + 25.6
const N = Number.increment(Math.floor((2 * REACH) / CELL))
const SIZE = N * N
const STEPS = Float64Array.of(1, -1, N, -N, Number.increment(N), Number.decrement(N), 1 - N, -1 - N)
// Straight on and across a corner.
const NEARNESS = Float64Array.from(EIGHT, n => (n < 4 ? 1 : Math.SQRT1_2))
const SHARES = new Float64Array(8)
// What a window is worked out in, one at a time: whoever needs another has the one on the bench finished first.
const AXIS = new Float64Array(SIZE)
const LAND = new Float64Array(SIZE)
const BASE = new Float64Array(SIZE)
const FIRM = new Float64Array(SIZE)
const STEEPEST = new Float64Array(SIZE)
const BITE = new Float64Array(SIZE)
const AREA = new Float64Array(SIZE)
const SPARE = new Float64Array(SIZE)
const SLOPE = new Float64Array(SIZE)
const ORDER = new Int32Array(SIZE)
const ROW_OF = new Int32Array(SIZE)
const COUNTS = new Int32Array(Number.increment(ROWS))
const LIFT = new Float32Array(SIZE)
const WINDOWS = Array.empty<{
	readonly i: number
	readonly j: number
	readonly seed: number
	readonly work: Errand<Window>
}>()
const BENCH = {work: Option.none<Errand<Window>>()}

type Window = {
	readonly carve: Float32Array
	// How far the land may rise, from 0 at a river to 1.
	readonly lift: Float32Array
}
export type Heading = {readonly x: number; readonly z: number}
// Kept for the last seed asked about: every place on the ground asks.
function blowing(seed: number) {
	if (WIND.seed !== seed) {
		const angle = scatter(seed, 17, 909) * 2 * Math.PI
		WIND.seed = seed
		WIND.x = exactCos(angle)
		WIND.z = exactSin(angle)
	}
	return WIND
}
export function windOf(seed: number) {
	return {x: blowing(seed).x, z: blowing(seed).z}
}
// All splintered rock of a country leans one way, a little off the line of its ridges.
export function leanOf(seed: number) {
	const wind = windOf(seed)
	return {x: 0.42 * wind.x - 0.907524 * wind.z, z: 0.42 * wind.z + 0.907524 * wind.x}
}

function notch(nth: number, k: number, seed: number) {
	return k + 0.5 + (scatter(nth, k, seed + 908) - 0.5) * 0.28
}

// Where a place lies among the ridges.
export class Lie {
	// Which ridge, counted down the wind, and which share of the way from its windward foot to the next.
	nth = 0
	share = 0
	// Along the ridge, and metres from the middle of the nearest saddle.
	along = 0
	saddle = 0
	// 1 in a saddle, 0 on the crest between two.
	gate = 0
	// The share at which the crest stands, its height there, and metres behind it, negative in front.
	crest = 0
	high = 0
	behind = 0

	find(x: number, z: number, seed: number) {
		const wind = blowing(seed)
		const down = x * wind.x + z * wind.z + 70 * noise(x, z, 690, seed + 901) + 8 * noise(x, z, 140, seed + 902)
		this.along = z * wind.x - x * wind.z + 6 * noise(x, z, 90, seed + 903)
		this.nth = Math.floor(down / SPAN)
		this.share = down / SPAN - this.nth
		// The rest depends only on the ridge and how far along it one stands.
		const row = this.nth * 1000 + 0.5
		const place = this.along / NOTCH - scatter(this.nth, 5, seed + 904)
		const k = Math.floor(place)
		const own = notch(this.nth, k, seed) - place
		const other =
			own > 0 ? notch(this.nth, Number.decrement(k), seed) - place : notch(this.nth, Number.increment(k), seed) - place
		this.saddle = smaller(Math.abs(own), Math.abs(other)) * NOTCH
		this.gate = 1 - smooth(this.saddle, 5, 27)
		this.crest =
			0.35 +
			0.1 * (scatter(this.nth, 7, seed + 905) - 0.5) +
			0.045 * noise(this.along, row * 58, 58, seed + 906) +
			0.12 * this.gate
		// Forty metres above the glens, give or take.
		this.high =
			41 * (0.84 + 0.3 * noise(this.along, row * 210, 210, seed + 907)) * (1 - 0.42 * (1 - smooth(this.saddle, 3, 38)))
		this.behind = (this.share - this.crest) * SPAN
		return this
	}
}
const LIE = new Lie()
const SPOT = new Lie()

// The bare form before water: 0 in the glen, 1 on the crest.
function rise(lie: Lie) {
	if (lie.share < lie.crest) {
		const from = lie.share / lie.crest
		const w = (1.1 * from * from) / (from + 0.1)
		// A fan of scree that steepens into the wall and breaks off sharp at the crest.
		return lerp(w * (0.3 + 0.7 * w * w), w, lie.gate)
	}
	const l = (lie.share - lie.crest) / (1 - lie.crest)
	return (1 - l) * (1 - l) * (1 + 0.8 * l)
}

// ---- What water cut -------------------------------------------------------------------------------------------------
// Windows of a coarse grid overlap. Each is worked out alone; where two meet their answers fade into one another.
function footOf(continent: number, lift: number) {
	return larger(0, continent * 0.39 - 3.5) + 1.4 + 15 * lift * lift
}

// Metres to the river, as the slope of its own field tells them, and what they allow the land.
function lifted(across: number, gx: number, gz: number, continent: number) {
	const far = Math.abs(across) / Math.sqrt(0.5 + 0.5 * (gx * gx + gz * gz))
	const t = clamp((far - 4) / 46)
	return t * (1.25 - 0.25 * t) * smooth(continent, 1, 14)
}
export function liftAt(x: number, z: number, seed: number) {
	const here = survey(x, z, seed)
	const gx = (survey(x + CELL, z, seed).axis - survey(x - CELL, z, seed).axis) / (2 * CELL)
	const gz = (survey(x, z + CELL, seed).axis - survey(x, z - CELL, seed).axis) / (2 * CELL)
	return lifted(here.axis, gx, gz, here.continent)
}

// The first and the last cell of every row.
function isBrink(k: number) {
	const a = k % N
	return a === 0 || a === Number.decrement(N)
}

// Water leaves a cell for all its lower neighbours, most of it down the steepest.
function pour(k: number) {
	if (isBrink(k) || k < N || k >= SIZE - N) return
	const here = f64(LAND, k)
	POUR.deepest = 0
	POUR.shares = 0
	for (const n of EIGHT) {
		const grade = (here - f64(LAND, k + f64(STEPS, n))) * f64(NEARNESS, n)
		const part = grade > 0 ? grade * grade * grade : 0
		SHARES[n] = part
		POUR.shares += part
		POUR.deepest = larger(POUR.deepest, grade)
	}
	SLOPE[k] = POUR.deepest / CELL
	if (POUR.shares <= 0) return
	const flow = f64(AREA, k) / POUR.shares
	for (const n of EIGHT) {
		const part = f64(SHARES, n)
		const to = k + f64(STEPS, n)
		if (part > 0) AREA[to] = f64(AREA, to) + flow * part
	}
}
// Visit the cells from the top down.
function rain() {
	// Sorted by height to three centimetres, by counting: the same everywhere, and quick.
	const top = {h: -Infinity}
	forRange(0, SIZE, k => {
		top.h = larger(top.h, f64(LAND, k))
		AREA[k] = CELL * CELL
	})
	forRange(0, Number.increment(ROWS), row => {
		COUNTS[row] = 0
	})
	forRange(0, SIZE, k => {
		const row = smaller(Number.decrement(ROWS), Math.floor((top.h - f64(LAND, k)) * 32))
		ROW_OF[k] = row
		COUNTS[Number.increment(row)] = Number.increment(COUNTS[Number.increment(row)] ?? 0)
	})
	forRange(1, ROWS, row => {
		COUNTS[row] = (COUNTS[row] ?? 0) + (COUNTS[Number.decrement(row)] ?? 0)
	})
	forRange(0, SIZE, k => {
		const row = ROW_OF[k] ?? 0
		const at = COUNTS[row] ?? 0
		ORDER[at] = k
		COUNTS[row] = Number.increment(at)
	})
	for (const k of ORDER) pour(k)
}

// Banks steeper than their stuff can stand slide into the gully below them.
function slide() {
	forRange(N, SIZE - N, k => {
		if (isBrink(k)) return
		const steep = f64(STEEPEST, k) * CELL
		MOST.h = Infinity
		for (const n of EIGHT) {
			MOST.h = smaller(MOST.h, f64(LAND, k + f64(STEPS, n)) + steep * (n < 4 ? 1 : Math.SQRT2))
		}
		if (f64(LAND, k) > MOST.h) LAND[k] = lerp(f64(LAND, k), MOST.h, 0.8)
	})
}

function rest(k: number, sign: number) {
	if (isBrink(k)) return
	const steep = f64(STEEPEST, k) * CELL
	LAND[k] = smaller(
		f64(LAND, k),
		steep +
			smaller(
				smaller(f64(LAND, k - sign), f64(LAND, k - sign * N)),
				smaller(f64(LAND, k - sign * Number.increment(N)), f64(LAND, k - sign * Number.decrement(N))) +
					Number.decrement(Math.SQRT2) * steep
			)
	)
}
// No slope for feet is steeper than they can climb, down to the foot of it: once each way over the grid.
function ramp() {
	for (const _ of [0, 1]) {
		forRange(N, SIZE - N, k => {
			rest(k, 1)
		})
		forRange(1, Number.increment(SIZE - 2 * N), n => {
			rest(SIZE - N - n, -1)
		})
	}
	forRange(0, SIZE, k => {
		FIRM[k] = f64(LAND, k)
	})
}

function soften() {
	for (const step of [1, N]) {
		forRange(0, SIZE, k => {
			AREA[k] = f64(SPARE, k)
		})
		forRange(N, SIZE - N, k => {
			SPARE[k] = 0.5 * f64(AREA, k) + 0.25 * (f64(AREA, k - step) + f64(AREA, k + step))
		})
	}
}

// One of four parts of every cell.
function eachOf(part: number, visit: (k: number) => void) {
	forRange(Math.floor((part * SIZE) / 4), Math.floor((Number.increment(part) * SIZE) / 4), visit)
}
// Pauses often: it is the longest single work in the country.
function* prepare(i: number, j: number, seed: number) {
	const x0 = i * CORE - REACH
	const z0 = j * CORE - REACH
	for (const part of QUARTERS) {
		eachOf(part, k => {
			const p = survey(x0 + (k % N) * CELL, z0 + Math.floor(k / N) * CELL, seed)
			AXIS[k] = p.axis
			LAND[k] = p.continent
		})
		yield
	}
	forRange(0, SIZE, k => {
		const a = k % N
		const b = Math.floor(k / N)
		const w = a > 0 ? 1 : 0
		const e = a < Number.decrement(N) ? 1 : 0
		const n = b > 0 ? N : 0
		const s = b < Number.decrement(N) ? N : 0
		const gx = (f64(AXIS, k + e) - f64(AXIS, k - w)) / ((w + e) * CELL)
		const gz = (f64(AXIS, k + s) - f64(AXIS, k - n)) / (((n + s) / N) * CELL)
		LIFT[k] = lifted(f64(AXIS, k), gx, gz, f64(LAND, k))
	})
	yield
	for (const part of QUARTERS) {
		eachOf(part, k => {
			const x = x0 + (k % N) * CELL
			const z = z0 + Math.floor(k / N) * CELL
			LIE.find(x, z, seed)
			const up = f32(LIFT, k)
			// The first rills, straight down the slope.
			const rill =
				2.6 *
				(1 - 0.8 * LIE.gate) *
				smooth(LIE.share, 0, 0.14) *
				(1 - smooth(LIE.share, 0.8, 1)) *
				noise(LIE.along + 0.3 * LIE.behind, LIE.behind * 0.2 + LIE.nth * 91, 15, seed + 912)
			const h = footOf(f64(LAND, k), up) + LIE.high * rise(LIE) * up + 1.3 * noise(x, z, 17, seed + 911) + rill
			BASE[k] = h
			LAND[k] = h
			STEEPEST[k] = lerp(
				REPOSE,
				2.8,
				smooth(LIE.share / LIE.crest, 0.2, 0.45) * (1 - smooth(LIE.behind, -1, 3)) * (1 - smooth(LIE.gate, 0.25, 0.8))
			)
			// Rock is hard but steep, the floor of a saddle packed firm.
			BITE[k] = (1 - 0.85 * LIE.gate) * (0.62 + 0.38 * smooth(Math.abs(LIE.behind), 3, 15)) * smooth(up, 0, 0.2)
		})
		yield
	}
	ramp()
	for (const power of [0.34, 0.42, 0.46]) {
		yield
		rain()
		yield
		forRange(0, SIZE, k => {
			const worn = power * f64(BITE, k) * larger(0, Math.sqrt(f64(AREA, k)) - 4) * smaller(f64(SLOPE, k), 1.1)
			LAND[k] = f64(LAND, k) - smaller(smaller(worn, 2.4), 0.55 * f64(SLOPE, k) * CELL)
		})
		slide()
	}
	yield
	slide()
	rain()
	yield
	// What the gullies lost lies in fans at their feet, where the ground no longer falls away.
	forRange(0, SIZE, k => {
		const lost = larger(0, Math.sqrt(f64(AREA, k)) - 9)
		SPARE[k] = smaller(4, 0.3 * lost) * (1 - smooth(f64(SLOPE, k), 0.12, 0.34)) * f64(BITE, k)
	})
	soften()
	soften()
	forRange(0, SIZE, k => {
		// A gully bites a dozen metres at most, however long it works.
		const depth = f64(FIRM, k) - f64(LAND, k)
		SPARE[k] = f64(FIRM, k) - f64(BASE, k) + f64(SPARE, k) - (depth > 0 ? (14 * depth) / (14 + depth) : depth)
	})
	return {carve: Float32Array.from(SPARE), lift: Float32Array.from(LIFT)} satisfies Window
}

function windowAt(i: number, j: number, seed: number) {
	// No two windows within fifteen hundred metres share a slot.
	const slot = (i - 16 * Math.floor(i / 16)) * 16 + (j - 16 * Math.floor(j / 16))
	const known = WINDOWS[slot]
	if (Predicate.isNotUndefined(known) && known.i === i && known.j === j && known.seed === seed) return known.work
	Option.map(BENCH.work, Struct.get('value'))
	const work = new Errand(prepare(i, j, seed))
	BENCH.work = Option.some(work)
	WINDOWS[slot] = {i, j, seed, work}
	return work
}
// Four neighbours in a row, weighed so that the slope runs on smoothly as well.
class Weights {
	private a = 0
	private b = 0
	private c = 0
	private d = 0
	put(t: number) {
		const s = 1 - t
		this.a = (s * s * s) / 6
		this.b = (3 * t * t * t - 6 * t * t + 4) / 6
		this.c = (3 * s * s * s - 6 * s * s + 4) / 6
		this.d = (t * t * t) / 6
	}
	over(a: number, b: number, c: number, d: number) {
		return this.a * a + this.b * b + this.c * c + this.d * d
	}
}
const ACROSS = new Weights()
const DOWN = new Weights()
function strip(field: Float32Array, k: number) {
	return ACROSS.over(f32(field, k), f32(field, Number.increment(k)), f32(field, k + 2), f32(field, k + 3))
}
function reading(field: Float32Array, k: number) {
	return DOWN.over(strip(field, k), strip(field, k + N), strip(field, k + 2 * N), strip(field, k + 3 * N))
}

// The neighbour's part: none in the middle of a window, half on the border.
function share(from: number) {
	return smooth(from, CORE / 2 - BAND, CORE / 2 + BAND)
}
// Has what the water cut round a place worked out a piece at a time, before anybody reads the land there.
export function* wears(x: number, z: number, seed: number) {
	if (climateAt(x, z, seed).comb <= 0) return
	const i = Math.floor(x / CORE + 0.5)
	const j = Math.floor(z / CORE + 0.5)
	const u = x - i * CORE
	const v = z - j * CORE
	// A neighbour has a part near the border only.
	const east = i + (share(Math.abs(u)) > 0 ? Math.sign(u) : 0)
	const south = j + (share(Math.abs(v)) > 0 ? Math.sign(v) : 0)
	for (const one of Array.cartesian([i, east], [j, south])) yield* finish(windowAt(one[0], one[1], seed))
}

function wornAt(x: number, z: number, seed: number) {
	const i = Math.floor(x / CORE + 0.5)
	const j = Math.floor(z / CORE + 0.5)
	const u = x - i * CORE
	const v = z - j * CORE
	WORN.carve = 0
	WORN.lift = 0
	function add(a: number, b: number, weight: number) {
		if (weight <= 0) return
		const w = windowAt(a, b, seed).value
		const p = (x - a * CORE + REACH) / CELL
		const q = (z - b * CORE + REACH) / CELL
		ACROSS.put(p - Math.floor(p))
		DOWN.put(q - Math.floor(q))
		const k = Number.decrement(Math.floor(q)) * N + Number.decrement(Math.floor(p))
		WORN.carve += weight * reading(w.carve, k)
		WORN.lift += weight * reading(w.lift, k)
	}
	const sx = u < 0 ? -1 : 1
	const sz = v < 0 ? -1 : 1
	const a = share(Math.abs(u))
	const b = share(Math.abs(v))
	add(i, j, (1 - a) * (1 - b))
	add(i + sx, j, a * (1 - b))
	add(i, j + sz, (1 - a) * b)
	add(i + sx, j + sz, a * b)
	return WORN
}
// ---- The land itself ------------------------------------------------------------------------------------------------
// Up slowly, down at once: every tooth leans the same way.
function tooth(at: number) {
	const t = at - Math.floor(at)
	return t < 0.8 ? t * 1.25 : (1 - t) * 5
}
export function combAt(at: Soil & {readonly comb: number}, seed: number) {
	if (at.comb <= 0) return NONE
	const wear = wornAt(at.x, at.z, seed)
	SPOT.find(at.x, at.z, seed)
	// Rock stands bare on the windward wall, and least in the saddles.
	const rock =
		smooth(SPOT.share / SPOT.crest, 0.3, 0.55) *
		(1 - smooth(SPOT.behind, -1, 3)) *
		(1 - 0.92 * SPOT.gate) *
		smooth(wear.lift, 0.1, 0.35)
	// Teeth on the windward lip. Behind them a firm path runs level with their feet.
	const lip = smooth(SPOT.behind, -8, -1.6) * (1 - smooth(SPOT.behind, -0.9, 1.4)) * (1 - SPOT.gate) * wear.lift
	const row = SPOT.nth * 77
	const teeth =
		lip > 0
			? lip *
				(2.4 + 2.6 * noise(SPOT.along, row, 41, seed + 922)) *
				(1.5 * tooth(SPOT.along / 13 + 1.4 * noise(SPOT.along, row, 26, seed + 921)) +
					0.6 * tooth(SPOT.along / 4.7 + noise(SPOT.along, row, 9, seed + 927)))
			: 0
	// Splintered ribs run down the wall, all leaning one way.
	const skew = SPOT.along + 0.45 * SPOT.behind
	const rib = rock > 0 ? 1 - Math.abs(noise(skew, SPOT.behind * 0.2 + row, 8.5, seed + 923)) : 0
	const splinter = rock > 0 ? noise(skew + 2 * rib, SPOT.behind * 0.3 + row, 4.3, seed + 924) : 0
	const face = rock * (1 - smooth(SPOT.behind, -4, 0)) * (6 * (rib * rib - 0.55) + 2.2 * (0.5 - Math.abs(splinter)))
	// Wind packs the snow into low waves across its way.
	const lee = smooth(SPOT.behind, 2, 16) * (1 - smooth(SPOT.share, 0.8, 0.97))
	// Spurs of rock part the snow into bowls.
	const out = smooth(SPOT.behind, 0, 6) * (1 - smooth(SPOT.share, 0.62, 0.86)) * (1 - SPOT.gate)
	const spine =
		out > 0
			? 1 -
				Math.abs(
					noise(
						SPOT.along + 0.3 * SPOT.behind + 7 * noise(at.x, at.z, 27, seed + 929),
						SPOT.behind * 0.3 + row,
						29,
						seed + 928
					)
				)
			: 0
	const spur = out * spine * spine * spine * spine
	const waves = lee * (0.35 * noise(SPOT.behind + 0.3 * SPOT.along, SPOT.along * 0.3, 7.5, seed + 925) + 0.1 * at.grit)
	const bare =
		footOf(at.continent, wear.lift) +
		SPOT.high * rise(SPOT) * wear.lift +
		wear.carve +
		teeth +
		face +
		waves +
		2.7 * spur * wear.lift +
		0.22 * at.grit
	// Blown off the crest and the wall, deep SPOT.behind them and in every gully.
	const drift = Number.increment(smooth(SPOT.behind, 1.5, 11)) - smooth(SPOT.share / SPOT.crest, 0.25, 0.55)
	const held = smooth(-wear.carve, 0.7, 3)
	const patchy = 0.5 * noise(at.x, at.z, 19, seed + 926) + 0.32 * at.grit
	MADE.snow =
		clamp((larger(clamp(drift), held * 0.9) - 0.38 + patchy * 0.6 - 1.1 * smooth(spur, 0.35, 0.8)) * 2.6) *
		smooth(wear.lift, 0.02, 0.13)
	// Snow lies on the rock with an edge of its own.
	const bed = bare + 0.6 * smooth(MADE.snow, 0.3, 0.62)
	// The lowest spurs run out into the lakes.
	MADE.bed = lerp(Number.decrement(at.continent * 0.5), bed, smooth(at.continent, -6, 7))
	return MADE
}

// ---- A bowl for one great fight -------------------------------------------------------------------------------------
// Cut into the lee of a high ridge between two saddles: a wall behind, a way in from each side, a way out downhill.
export type Fin = {
	readonly half: {readonly x: number; readonly y: number; readonly z: number}
	readonly lean: {readonly x: number; readonly z: number}
	readonly x: number
	readonly y: number
	readonly z: number
}
export type Cirque = {
	readonly at: {readonly x: number; readonly y: number; readonly z: number}
	// The way out downhill, and from the middle towards the two ways in.
	readonly down: Heading
	readonly fins: readonly Fin[]
	readonly radius: number
	readonly ways: readonly [Heading, Heading, Heading]
}

function within(value: number, room: number) {
	const low = Math.floor(value / FIELD) * FIELD
	return clamp(value, low + room, low + FIELD - room)
}

// How good a bowl there would be, if it lies within its realm and off the start, its wall is high enough and its floor
// climbs all the way to it.
function merit(at: Heading, here: Lie, realm: Heading & {readonly seed: number}) {
	const seed: number = realm.seed
	const x = at.x - realm.x * REALM
	const z = at.z - realm.z * REALM
	const isRoomy = smaller(x, z) >= FAR && larger(x, z) <= REALM - FAR && larger(Math.abs(at.x), Math.abs(at.z)) >= 170
	const wind = windOf(seed)
	const crest = here.high * liftAt(at.x - wind.x * BEHIND, at.z - wind.z * BEHIND, seed)
	const lift = liftAt(at.x, at.z, seed)
	return Option.liftPredicate(
		crest + 0.2 * here.saddle + 8 * lift,
		() => isRoomy && crest >= 24 && lift >= 0.62 && liftAt(at.x + wind.x * 18, at.z + wind.z * 18, seed) >= 0.4
	)
}
export function surveyCirques(i: number, j: number, seed: number) {
	const here = new Lie()
	const wind = windOf(seed)
	const n = Math.floor((REALM - 2 * FAR) / 26)
	return pipe(
		Array.range(0, Number.decrement(n * n)),
		Array.flatMap(k => {
			const at = {x: i * REALM + FAR + ((k % n) + 0.5) * 26, z: j * REALM + FAR + (Math.floor(k / n) + 0.5) * 26}
			here.find(at.x, at.z, seed)
			if (here.saddle < 26 || Math.abs(here.behind - BEHIND) > 24 || climateAt(at.x, at.z, seed).comb < 0.98) return []
			// Down or up the wind until the crest stands where the wall must be.
			forRange(0, 4, () => {
				at.x += (BEHIND - here.behind) * wind.x
				at.z += (BEHIND - here.behind) * wind.z
				here.find(at.x, at.z, seed)
			})
			if (Math.abs(here.behind - BEHIND) > 1.5 || here.saddle < 28) return []
			return Option.toArray(
				Option.map(merit(at, here, {seed, x: i, z: j}), worth => ({down: wind, merit: worth, ...at}))
			)
		}),
		Array.sortWith(seat => -seat.merit, Number.Order)
	)
}

export function* cirque(i: number, j: number, seed: number) {
	const found = Array.head(surveyCirques(i, j, seed))
	yield
	// Where the floor runs out level: there the slope outside meets it.
	const brim = Array.flatMap(Option.toArray(found), seat =>
		Array.map([-12, 0, 12], u => ({
			x: seat.x + seat.down.x * 21 - seat.down.z * u,
			z: seat.z + seat.down.z * 21 + seat.down.x * u
		}))
	)
	for (const at of brim) yield* wears(at.x, at.z, seed)
	return Option.map(found, seat => {
		const down = seat.down
		const y =
			Number.sumAll(
				Array.map(
					brim,
					at => combAt({...at, comb: 1, continent: survey(at.x, at.z, seed).continent, grit: 0}, seed).bed
				)
			) / 3
		const side = {x: -down.z, z: down.x}
		function toward(u: number, v: number) {
			return {x: side.x * u + down.x * v, z: side.z * u + down.z * v}
		}
		return {
			at: {x: seat.x, y, z: seat.z},
			down,
			fins: Array.map([0, 1, 2], k => {
				const roll = scatter(i * 3 + k, j, seed + 931)
				const tall = 4.7 + 1.5 * scatter(i * 3 + k, j, seed + 932)
				// Never in the way out downhill, a quarter turn on.
				const angle =
					Math.PI / 2 + (k + 0.5 + 0.28 * (scatter(i, j, seed + 933) - 0.5) + 0.12 * (roll - 0.5)) * 2.0943951023931953
				const half = {x: 1.2 + 0.3 * roll, y: (tall + 1.6) / 2, z: 2.7 + 0.8 * roll}
				// A fin never stands across the border of a field.
				const room = exactHypot(half.x, half.z) + 0.05
				const at = toward(16 * exactCos(angle), 16 * exactSin(angle))
				return {half, lean: leanOf(seed), x: within(seat.x + at.x, room), y: y + tall, z: within(seat.z + at.z, room)}
			}),
			radius: FLOOR,
			ways: [toward(0.96, 0.28), toward(-0.96, 0.28), down]
		} satisfies Cirque
	})
}

function open(c: Cirque, dx: number, dz: number, r: number) {
	return Array.reduce(c.ways, 0, (widest, way) => larger(widest, smooth((dx * way.x + dz * way.z) / r, 0.74, 0.975)))
}
export function hollow(
	c: Cirque,
	at: {readonly x: number; readonly z: number},
	node: {readonly bed: number; readonly snow: number},
	seed: number
) {
	const x: number = at.x
	const z: number = at.z
	const dx = x - c.at.x
	const dz = z - c.at.z
	const r = exactHypot(dx, dz)
	if (r >= FAR) return node
	const out = larger(0, r - FLOOR)
	const way = r > FLOOR ? open(c, dx, dz, r) : 0
	// The wall breaks back in bays and stands out in ribs, the ways stay even.
	const bays = (1 - way) * smooth(out, 0, 3) * (1.9 * noise(x, z, 8.5, seed + 934) + 0.9 * noise(x, z, 3.7, seed + 935))
	const wall = larger(0, out + bays) * lerp(WALL, WAY, way) - (WALL - WAY) * (1 - way) * smaller(out, 2.2)
	const grain = 0.22 * noise(x, z, 5, seed + 936)
	const level = larger(node.bed, c.at.y - 0.25 + grain - WAY * out)
	// The lesser of the slope and the wall, rounded where they meet.
	const top = c.at.y + 0.25 + grain + wall
	const round = 0.1 + 2.2 * smooth(out, 1, 7)
	const h = clamp(0.5 + (top - level) / (2 * round))
	HOLLOW.bed = lerp(lerp(top, level, h) - round * h * (1 - h), node.bed, smooth(r, FAR - 16, FAR))
	// Trodden and swept: snow lies in the bowl only in patches.
	HOLLOW.snow = node.snow * (1 - 0.45 * (1 - smooth(r, FLOOR - 4, FLOOR + 3)))
	return HOLLOW
}
export function hollows(c: Cirque, x: number, z: number, margin: number) {
	const dx = x - c.at.x
	const dz = z - c.at.z
	const r = exactHypot(dx, dz)
	return r < FLOOR + 0.6 + margin || (r < FLOOR + 25.5 + margin && open(c, dx, dz, r) > 0.3)
}
