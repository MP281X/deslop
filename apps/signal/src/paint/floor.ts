// Strokes that lie on what is there: where they lie, and what is thrown over it.
import {Array, Function, Number} from 'effect'

import type {Landscape} from './effect.ts'
import type {Pen} from './pen.ts'
import {within} from './values.ts'
import type {Range} from './values.ts'

import {clamp, f32, forRange, isFiniteNumber, larger, lerp, smaller} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

// Lines out of the middle of a relief, and its rows, a metre apart.
const LINES = 72
const ROWS = 10

// Something that happened on the ground: where, which way is ahead there, when, and what tells it from others.
export class Lies {
	readonly at = new Vec()
	readonly ahead = new Vec()
	seed = 0
	start = -Infinity
	turn(yaw: number) {
		this.ahead.put(Math.sin(yaw), 0, Math.cos(yaw))
	}
}
// Ahead of a place and beside it, and which way is out from there.
export type Rim = {ahead: number; aside: number; outAhead: number; outAside: number}

// Dust that runs out from a rim and thins from behind.
export type Dust = {
	readonly dyes: readonly number[]
	readonly fades: Readonly<Range>
	readonly far: Readonly<Range>
	readonly least: number
	readonly lift: number
	readonly near: Readonly<Range>
	readonly out: number
	readonly thins: number
	readonly up: number
	readonly wear: Readonly<Range>
	readonly wears: number
}
// One of them: how it leaves the ground if it does, and how old it is.
export type Puff = {
	readonly bends: number
	readonly far: number
	readonly paint: number
	readonly rise: number
	readonly seed: number
	readonly t: number
	readonly width: number
}
// Something small that tumbles: the ground under it, half its length, how far it has turned, and the way it lies.
export type Scrap = {
	readonly ground: number
	readonly long: number
	readonly turned: number
	readonly way: number
	readonly widths: readonly number[]
}

export class Floor {
	private readonly land: Landscape['land']
	private readonly pen: Pen
	private readonly spot = new Vec()
	constructor(pen: Pen, bank: Landscape) {
		this.land = bank.land
		this.pen = pen
	}

	// Over a void it stays as high as `y`.
	height(x: number, z: number, y: number) {
		const ground = this.land.floor(x, z, y)
		return isFiniteNumber(ground) ? ground : y
	}

	// Metres ahead of a place, beside it and over the ground.
	lay(lies: Lies, ahead: number, aside: number, up: number) {
		const x = lies.at.x + lies.ahead.x * ahead + lies.ahead.z * aside
		const z = lies.at.z + lies.ahead.z * ahead - lies.ahead.x * aside
		return this.spot.put(x, this.height(x, z, lies.at.y) + up, z)
	}

	out(lies: Lies, rim: Rim, far: number, up: number) {
		return this.lay(lies, rim.ahead + rim.outAhead * far, rim.aside + rim.outAside * far, up)
	}

	puff(lies: Lies, rim: Rim, dust: Dust, one: Puff) {
		const go = 1 - (1 - smaller(1, one.t / dust.out)) ** 2
		const old = clamp((one.t - dust.fades.from) / (dust.fades.to - dust.fades.from))
		const far = dust.least + within(dust.far, one.far) * go
		const near = far * within(dust.near, old)
		this.pen.choose(one.paint, one.seed, dust.lift)
		this.pen.fade(within(dust.wear, old))
		if (one.rise === 0) this.pen.lie()
		this.pen.strip(6, (point, u) => {
			point.set(this.out(lies, rim, lerp(near, far, u), dust.up + one.rise * go * u ** one.bends))
			point.setTip(one.width * Math.sin(Math.PI * lerp(0.1, 1, u)) * (1 - dust.thins * old) + 0.002, dust.wears * u)
		})
	}

	scrap(at: Vec, one: Scrap) {
		const flat = Math.cos(one.turned)
		const steep = Math.sin(one.turned)
		this.pen.strip(4, (point, u, nth) => {
			const by = one.long * Number.decrement(2 * u)
			point.put(
				at.x + flat * by * Math.cos(one.way),
				larger(one.ground, at.y + steep * by),
				at.z + flat * by * Math.sin(one.way)
			)
			point.setTip(one.long * (one.widths[nth] ?? 0))
		})
	}
}

// The ground round a place that stays where it is: each row is looked up once, when something first reaches it.
export class Relief {
	readonly at = new Vec()
	private readonly floor: Floor
	private readonly heights = new Float32Array(LINES * ROWS)
	private readonly known = Array.makeBy(ROWS, Function.constFalse)
	constructor(floor: Floor) {
		this.floor = floor
	}

	settle(at: Vec) {
		if (this.at.distance(at) < 0.05) return
		this.at.set(at)
		forRange(0, ROWS, row => {
			this.known[row] = false
		})
	}

	// So far out of the middle that way, over the ground.
	lay(angle: number, far: number, up: number, out: Vec) {
		const row = clamp(far, 0, Number.decrement(ROWS))
		const low = Math.floor(row)
		const near = this.height(low, angle)
		const y = row > low ? lerp(near, this.height(Number.increment(low), angle), row - low) : near
		return out.put(this.at.x + Math.sin(angle) * far, y + up, this.at.z + Math.cos(angle) * far)
	}

	private height(row: number, angle: number) {
		if (this.known[row] !== true) this.look(row)
		const line = (angle / (2 * Math.PI)) * LINES
		const before = Math.floor(line)
		const nth = ((before % LINES) + LINES) % LINES
		const next = Number.increment(nth) % LINES
		return lerp(f32(this.heights, row * LINES + nth), f32(this.heights, row * LINES + next), line - before)
	}

	private look(row: number) {
		this.known[row] = true
		forRange(0, LINES, nth => {
			const angle = (nth / LINES) * 2 * Math.PI
			const x = this.at.x + Math.sin(angle) * row
			const z = this.at.z + Math.cos(angle) * row
			this.heights[row * LINES + nth] = this.floor.height(x, z, this.at.y)
		})
	}
}
