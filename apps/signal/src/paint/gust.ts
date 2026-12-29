// A leaf crossing the lens belongs to the wind at takeoff, not to the moving camera.
// Keep the hero and every blade signalling an attack clear of foreground leaves.
import {Array, Number, Option, Predicate} from 'effect'

import type {Picture} from './effects.ts'

import type {Standing} from '#hands/subject.ts'
import {weatherDice} from '#render/dice.ts'
import {hourOf} from '#render/hour.ts'
import {gustOf} from '#render/storm.ts'
import {cross, dot, minus, moved, scaled, unit} from '#render/triple.ts'
import {clamp, f64, forRange, smaller, smooth} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {STORM_SEED, WIND} from '#rules/weather.ts'

const SLOT = 3.4
const CROSS = 0.4
const SMALL = 26
const NEAR = 1.05
const SLANT: Vec3 = [0, 1, 0.01]
const NO_DICE = new Float64Array(11)
const SMALL_DICE = Array.makeBy(SMALL, j =>
	Float64Array.from({length: 11}, (_, i) => weatherDice(STORM_SEED, 777, j, i))
)

type Lens = {readonly at: Vec3; readonly forward: Vec3; readonly right: Vec3; readonly up: Vec3}
type Wind = {
	readonly dt: number
	readonly frame: Picture
	readonly gust: number
	readonly lens: Lens
	readonly rain: number
}
type Flight = {hush: number; readonly k: number; readonly lens: Lens; readonly side: number; readonly top: boolean}
type Shield = {readonly direction: Vec3; readonly far: number; readonly hero: boolean}
type Leaf = {
	readonly along: Vec3
	readonly at: Vec3
	readonly curl: number
	readonly kind: number
	readonly large: boolean
	readonly look: number
	readonly over: Vec3
	readonly size: number
}

function away(axis: Vec3, d: Vec3) {
	return Math.acos(smaller(1, dot(axis, d) / Math.hypot(...d)))
}
function wrapped(x: number, side: number) {
	return x - side * Math.floor(x / side)
}
function edge(x: number, side: number) {
	return 1 - Math.abs(Number.decrement((x / side) * 2))
}

export class Gust {
	readonly words = new Float32Array(12 + 16 * Number.increment(SMALL))
	count = 0
	private flight: Option.Option<Flight> = Option.none()
	private last = 0
	private shields: readonly Shield[] = []
	constructor() {
		this.words.set([0.9, 0.31, 0.13, 0, 0.56, 0.13, 0.13, 0, 0.96, 0.72, 0.33, 0])
	}

	update(frame: Picture, warns: (one: Standing) => boolean) {
		const [x, y, z, yaw, pitch] = frame.cam
		const a = Math.cos(yaw)
		const b = Math.sin(yaw)
		const c = Math.cos(pitch)
		const d = Math.sin(pitch)
		const lens: Lens = {at: [x, y, z], forward: [b * c, d, a * c], right: [-a, 0, b], up: [-b * d, c, -a * d]}
		const t: number = frame.clock
		const wind: Wind = {dt: clamp(t - this.last, 0, 0.1), frame, gust: gustOf(t), lens, rain: hourOf(t).rain}
		this.last = t
		this.count = 0
		this.words[3] = frame.biome.bloom
		this.words[7] = frame.calm ? 0 : frame.biome.fire
		this.words[11] = frame.biome.dust
		this.shields = Array.flatMap(frame.standing, one => {
			const hero = one.nth === 0
			if (!hero && !warns(one)) return []
			const to: Vec3 = [one.at.x - x, Number.increment(one.at.y) - y, one.at.z - z]
			return [{direction: unit(to), far: Math.hypot(...to), hero}]
		})
		if (!frame.calm) this.close(wind)
		const many = frame.calm ? 4 : SMALL * (0.28 + 0.27 * wind.rain + 0.45 * wind.gust)
		forRange(0, smaller(SMALL, Math.ceil(many)), j => this.far(wind, j, smaller(1, many - j)))
	}

	private covers(d: Vec3, size: number) {
		const z = Math.hypot(...d)
		return Array.some(this.shields, shield => {
			if (shield.hero) return z < 3 && away(shield.direction, d) < Math.atan2(1.15, shield.far) + size / z
			return z < shield.far && away(shield.direction, d) < Math.atan2(1.45, shield.far) + size / z + 0.06
		})
	}

	private put(leaf: Leaf) {
		this.words.set(
			[...leaf.at, leaf.size, ...leaf.along, leaf.curl, ...leaf.over, leaf.kind, leaf.look, leaf.large ? 1 : 0, 0, 0],
			12 + 16 * this.count
		)
		this.count = Number.increment(this.count)
	}

	private close(wind: Wind) {
		const k = Math.floor(wind.frame.clock / SLOT)
		const s = (wind.frame.clock - (k * SLOT + weatherDice(STORM_SEED, k, 0) * (SLOT - CROSS))) / CROSS
		if (
			!Number.between(s, {maximum: 1, minimum: 0}) ||
			weatherDice(STORM_SEED, k, 1) >= 0.4 + 0.3 * wind.rain + 0.3 * wind.gust
		) {
			return
		}
		const side = WIND.x * wind.lens.right[0] + WIND.z * wind.lens.right[2] < 0 ? -1 : 1
		const active = Option.getOrUndefined(this.flight)
		const flight: Flight =
			Predicate.isNotUndefined(active) && active.k === k
				? active
				: {hush: 0, k, lens: wind.lens, side, top: weatherDice(STORM_SEED, k, 2) < 0.62}
		this.flight = Option.some(flight)
		const tall = NEAR * Math.tan(wind.frame.cam[5] / 2)
		const broad = tall * wind.frame.aspect
		const toward = weatherDice(STORM_SEED, k, 3) < 0.5 ? -1 : 1
		const x = flight.top
			? flight.side * (broad + 0.08) * Number.decrement(2 * s)
			: toward * broad * (0.8 + 0.1 * weatherDice(STORM_SEED, k, 4)) + flight.side * 0.16 * broad * (s - 0.5)
		const y = flight.top
			? tall * (0.66 + 0.24 * weatherDice(STORM_SEED, k, 3) - 0.1 * s + 0.03 * Math.sin(s * 9))
			: (tall + 0.08) * (1 - 1.25 * s)
		const at = moved(moved(moved(flight.lens.at, flight.lens.right, x), flight.lens.up, y), flight.lens.forward, NEAR)
		if (this.covers(minus(at, wind.lens.at), 0.06)) flight.hush = s < 0.1 ? 1 : smaller(1, flight.hush + wind.dt / 0.05)
		if (flight.hush >= 1) return
		const rollAngle = weatherDice(STORM_SEED, k, 5) * 6 + s * 2.2 * flight.side
		const tip = (weatherDice(STORM_SEED, k, 6) < 0.5 ? -1 : 1) * (0.75 + 0.3 * Math.sin(s * 5))
		const along = unit(
			moved(
				moved(scaled(flight.lens.right, Math.cos(rollAngle)), flight.lens.up, Math.sin(rollAngle)),
				flight.lens.forward,
				0.55 * Math.sin(s * 3 + weatherDice(STORM_SEED, k, 7) * 6)
			)
		)
		const over = unit(cross(along, moved(scaled(flight.lens.forward, Math.cos(tip)), flight.lens.up, Math.sin(tip))))
		this.put({
			along,
			at,
			curl: 0.5,
			kind: 0,
			large: true,
			look: weatherDice(STORM_SEED, k, 8),
			over: scaled(over, 1 - flight.hush),
			size: 0.044 + 0.01 * weatherDice(STORM_SEED, k, 7)
		})
	}

	private far(wind: Wind, j: number, more: number) {
		const dice = SMALL_DICE[j] ?? NO_DICE
		const t: number = wind.frame.clock
		const drift = WIND.speed * 0.34 * (0.7 + 0.5 * wind.rain) * (0.8 + 0.4 * f64(dice, 3)) * t
		const [x, y, z] = wind.lens.at
		const dx = wind.lens.forward[0] * 3.5
		const dz = wind.lens.forward[2] * 3.5
		const u = wrapped(f64(dice, 0) * 9 + WIND.x * drift - (x + dx) + 4.5, 9)
		const lift = wind.frame.biome.fire * 0.46 + wind.frame.biome.bloom * 0.22 + wind.frame.biome.dust * 0.08
		const v = wrapped(
			f64(dice, 1) * 3.4 -
				t * (0.25 + 0.2 * f64(dice, 4)) +
				(0.3 + lift) * Math.sin(t * Number.increment(f64(dice, 5)) + j) -
				y +
				1.7,
			3.4
		)
		const w = wrapped(f64(dice, 2) * 9 + WIND.z * drift - (z + dz) + 4.5, 9)
		const d: Vec3 = [u - 4.5 + dx, v - 1.7 + 0.3, w - 4.5 + dz]
		const rim = smaller(edge(u, 9), smaller(edge(v, 3.4), edge(w, 9)))
		const show =
			smooth(rim, 0, 0.12) * smooth(Math.hypot(...d), 1.3, 1.9) * smooth(away(wind.lens.forward, d), 0.13, 0.24) * more
		const size = j % 2 === 0 ? 0.065 + 0.025 * f64(dice, 6) : 0.1 + 0.06 * f64(dice, 6)
		if (show < 0.02 || this.covers(d, size)) return
		const a = f64(dice, 7) * 6 + t * (0.8 + f64(dice, 8))
		const b = Math.sin(t * 1.3 + j) * 0.8 + 0.3
		const c = t * (2 + 2 * f64(dice, 9))
		const along = unit([Math.cos(a) * Math.cos(b), Math.sin(b), Math.sin(a) * Math.cos(b)])
		const o = unit(cross(along, SLANT))
		this.put({
			along,
			at: moved(wind.lens.at, d, 1),
			curl: 0.3,
			kind: j % 2,
			large: false,
			look: f64(dice, 10),
			over: moved(scaled(o, Math.cos(c)), cross(o, along), Math.sin(c)),
			size:
				size * show * (1 - 0.62 * wind.frame.biome.fire - 0.5 * wind.frame.biome.dust - 0.23 * wind.frame.biome.bloom)
		})
	}
}
