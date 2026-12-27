// What is left of a life, as one stroke of the brush. What a blow took stays bright, then runs out.
import {Array, Function, Number, Option, Tuple, pipe} from 'effect'

import {Dice} from './shapes.ts'
import type {Point} from './shapes.ts'
import {BONE, INK, PALE, RED, Sheet} from './sheet.ts'

import {clamp, forRange, lerp, soft} from '#rules/math.ts'

// Milliseconds a loss stays before it runs out.
const STAY = 500
const PARTS = 64

// The middle of the stroke, the way out of it, and how wide it is on either side.
type Rib = readonly [x: number, y: number, outX: number, outY: number, over: number, under: number]

type Sweep = {
	readonly ribs: readonly Rib[]
	// How much of the paint lies before each rib, so that half a life is half the paint.
	readonly sums: readonly number[]
}

type Form = {
	readonly across: number
	readonly end: number
	readonly high: number
	readonly seed: number
	readonly start: number
	readonly weight: number
}

function sweepOf(form: Form) {
	const dice = new Dice(form.seed)
	const ribs = Array.mapAccum(Array.range(0, PARTS), {over: 0, under: 0}, (sway, part) => {
		const share = part / PARTS
		const angle = Math.PI * (1 - (0.04 + share * 0.92))
		const x = Math.cos(angle)
		const y = Math.sin(angle)
		const size = Number.max(Math.hypot(x / form.across, y / form.high), 1e-9)
		const thin = pipe(1, Number.min(share / form.start), Number.min((1 - share) / form.end))
		const weight = form.weight * (0.2 + 0.8 * thin ** 0.75)
		const next =
			part % 2 === 0
				? {over: sway.over * 0.6 + (dice.roll() - 0.5) * 0.3, under: sway.under * 0.6 + (dice.roll() - 0.5) * 0.3}
				: sway
		return Tuple.make(next, [
			x * form.across,
			y * form.high,
			x / form.across / size,
			y / form.high / size,
			weight * (1 + next.over),
			weight * (1 + next.under)
		] satisfies Rib)
	})[1]
	const sums = pipe(
		ribs,
		Array.zip(Array.drop(ribs, 1)),
		Array.scan(0, (sum, pair) => {
			const [from, to] = pair
			return sum + Math.hypot(to[0] - from[0], to[1] - from[1]) * (to[4] + to[5] + from[4] + from[5])
		})
	)
	const whole = sums[PARTS] ?? 1
	return {ribs, sums: Array.map(sums, sum => sum / whole)} satisfies Sweep
}

// How far along the brush had come when this much was painted.
function reachOf(sweep: Sweep, part: number) {
	if (part <= 0) return 0
	const at = pipe(
		sweep.sums,
		Array.findFirstIndex(sum => sum >= part),
		Option.getOrElse(Function.constant(PARTS)),
		Number.clamp({maximum: PARTS, minimum: 1})
	)
	const before = sweep.sums[Number.decrement(at)] ?? 0
	return (Number.decrement(at) + clamp((part - before) / ((sweep.sums[at] ?? 1) - before))) / PARTS
}

type Piece = {
	readonly from: number
	// So many points fatter.
	readonly more: number
	readonly to: number
}

// One side of a piece, cut at a slant like a brush leaves it.
function sideOf(sweep: Sweep, piece: Piece, side: {readonly isOver: boolean}) {
	const lean = side.isOver ? 0.018 : -0.018
	const from = piece.from > 0 ? clamp(piece.from + lean) : 0
	const to = piece.to < 1 ? clamp(piece.to + lean) : 1
	const first = Math.ceil(from * PARTS + 0.01)
	return Array.map(
		[
			from,
			...pipe(
				Number.max(0, Math.ceil(to * PARTS - 0.01) - first),
				count => (count > 0 ? Array.range(first, Number.decrement(first + count)) : []),
				Array.map(step => step / PARTS)
			),
			Number.max(from, to)
		],
		share => {
			const index = Number.min(Number.decrement(PARTS), Math.floor(share * PARTS))
			const by = share * PARTS - index
			const here: readonly number[] = sweep.ribs[index] ?? []
			const next = sweep.ribs[Number.increment(index)] ?? here
			const [x, y, outX, outY, over, under] = Array.map(here, (value, axis) => lerp(value, next[axis] ?? value, by))
			const wide = side.isOver ? Number.max(0.2, (over ?? 0) + piece.more) : -Number.max(0.2, (under ?? 0) + piece.more)
			return Tuple.make((x ?? 0) + (outX ?? 0) * wide, (y ?? 0) + (outY ?? 0) * wide) satisfies Point
		}
	)
}

function pathOf(sweep: Sweep, piece: Piece) {
	const path = new Path2D()
	const outline = Array.appendAll(
		sideOf(sweep, piece, {isOver: true}),
		Array.reverse(sideOf(sweep, piece, {isOver: false}))
	)
	forRange(0, outline.length, index => {
		const point = outline[index] ?? [0, 0]
		if (index === 0) path.moveTo(point[0], point[1])
		else path.lineTo(point[0], point[1])
	})
	path.closePath()
	return path
}

export class Life {
	// Half its width, and how far its bow rises above its ends.
	across = 0
	high = 0
	// Half the height of its sheet.
	low = 0
	// The share of it that is left.
	left = 1

	private from = 1
	private grownAt = -Infinity
	private lostAt = -Infinity
	private readonly isOver: boolean
	private readonly sheet: Sheet
	private readonly still = matchMedia('(prefers-reduced-motion: reduce)')
	private sweep: Sweep = {ribs: [], sums: []}
	private was = 1
	private whole = new Path2D()

	// Mine lies in the corner, the enemy's over its head.
	constructor(host: HTMLElement, place: {readonly isOver: boolean}) {
		this.isOver = place.isOver
		this.sheet = new Sheet(host)
	}

	size(density: number, by: number) {
		const weight = (this.isOver ? 5.2 : 9) * by
		this.across = (this.isOver ? 43 : 76) * by
		this.high = (this.isOver ? 9 : 4) * by
		this.low = weight + this.high + 14
		const ends = this.isOver ? {end: 0.32, seed: 11, start: 0.2} : {end: 0.5, seed: 4, start: 0.09}
		this.sweep = sweepOf({...ends, across: this.across, high: -this.high, weight})
		this.whole = pathOf(this.sweep, {from: 0, more: 0, to: 1})
		this.sheet.size(density, this.across + 14, this.low)
	}

	start(left: number) {
		this.left = left
		this.was = left
		this.from = left
		this.lostAt = -Infinity
		this.grownAt = -Infinity
	}

	private lost(now: number) {
		const age = now - this.lostAt
		const stays = this.still.matches ? 0 : 1 - soft(age, STAY, STAY + 260)
		return this.left + (this.was - this.left) * (this.still.matches && age < STAY ? 1 : stays)
	}

	tell(left: number, now: number) {
		if (left < this.left - 1e-4) {
			this.was = Number.max(left, this.lost(now))
			this.lostAt = now
			this.from = left
		} else if (left > this.left + 1e-4) {
			this.from = this.left
			this.grownAt = now
			this.was = left
		} else {
			return
		}
		this.left = left
	}

	draw(x: number, y: number, now: number, strength = 1) {
		const isStill = this.still.matches
		const left = this.from + (this.left - this.from) * (isStill ? 1 : soft(now - this.grownAt, 0, 420))
		const was = this.lost(now)
		const age = now - this.lostAt
		// The bright piece jumps out for the first moments.
		const more = was > left + 0.002 && !isStill ? Number.round(6 * (1 - soft(age, 40, 190)), 0) / 2 : 0
		// Mine is not where the eye is: a blow shakes it, harder when it took more.
		const shake = this.isOver || isStill || age > 300 ? 0 : (3 + 12 * (this.was - this.left)) * (1 - age / 300) ** 1.5
		const isShaking = shake > 0
		this.sheet.put(
			isShaking ? x + shake * Math.cos(age / 9.5) : x,
			isShaking ? y + shake * 0.45 * Math.sin(age / 7) : y
		)
		this.sheet.show(Number.round(strength * 20, 0) / 20, 120)
		this.sheet.draw(`${Number.round(left * 300, 0)},${Number.round(was * 200, 0)},${more}`, () => {
			this.paint({left, more, was})
		})
	}

	private paint(now: {readonly left: number; readonly more: number; readonly was: number}) {
		const edge = this.isOver ? 1 : 1.3
		this.sheet.line(this.whole, INK, 6.6 * edge)
		this.sheet.line(this.whole, BONE, 4 * edge)
		this.sheet.flood(this.whole, INK)
		const to = reachOf(this.sweep, now.left)
		const end = reachOf(this.sweep, now.was)
		if (now.left > 0) {
			this.sheet.flood(pathOf(this.sweep, {from: 0, more: 0, to}), this.isOver ? RED : '#2fa08c')
		}
		if (end <= to + 0.004) return
		const lost = pathOf(this.sweep, {from: to, more: now.more, to: end})
		if (now.more > 0) this.sheet.line(lost, INK, 3)
		this.sheet.flood(lost, PALE)
	}

	hide(ms: number) {
		this.sheet.show(0, ms)
	}
}
