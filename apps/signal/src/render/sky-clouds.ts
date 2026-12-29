// The clouds as lists of strokes, for any moment: every number of a cloud wanders to another in three quarters of an
// hour, each at its own time, so a cloud is always there and never the same. Twelve numbers a stroke: place, form, face.
import {Array, Number, Order, Tuple} from 'effect'

import {hashOf} from './dice.ts'

import {larger, positiveMod, smaller} from '#rules/math.ts'

// Seven large bodies round the compass, one always in the lens, which takes in a radian.
export const BODIES = 7

type Lump = {
	readonly own: readonly (readonly number[])[]
	readonly shade: readonly number[]
	readonly small: boolean
	readonly y: number
}

function half(value: number) {
	return smaller(1, larger(0, 0.5 + 0.5 * value))
}

class Cloud {
	readonly strokes = Array.empty<readonly number[]>()
	private lumps = 0
	private readonly nth: number
	private readonly seconds: number
	private throws = 0

	constructor(nth: number, seconds: number) {
		this.nth = nth
		this.seconds = seconds
		// By turns a tall one that starts low and a wide one that hangs high: from a square between houses the eye sees
		// from .33 up, from a terrace from 0.
		const x = 0.45 + (nth * 2 * Math.PI) / BODIES + this.r(-0.1, 0.1)
		if (nth % 2 === 0) {
			this.heap(
				[x, this.r(0.15, 0.2), this.r(0.27, 0.34), this.r(0.46, 0.6)],
				nth % 4 === 0 ? 3 : 2,
				this.r(-0.14, 0.14)
			)
		} else {
			this.heap([x, this.r(0.28, 0.33), this.r(0.31, 0.37), this.r(0.25, 0.34)], 1, 0)
		}
		this.long([x + this.r(0.38, 0.52), this.r(0.1, 0.21), this.r(0.22, 0.32), 0.011], 4, this.r(-0.02, 0.02))
		this.torn(x + this.r(0.4, 0.5), this.r(0.36, 0.62))
		// A long sweep of the dry brush, high up.
		if (nth % 3 === 0) {
			this.long([x + this.r(0.3, 0.5), this.r(0.54, 0.62), this.r(0.26, 0.34), 0.015], 5, this.r(-0.07, 0.07))
		}
	}

	// The n-th number of a cloud goes from one throw to the next, gently, and each has its own hour.
	private r(low = 0, high = 1) {
		this.throws = Number.increment(this.throws)
		const phase = this.seconds / 2700 + hashOf(this.nth * 977 + 7741, Number.increment(this.throws * 2))
		const whole = Math.floor(phase)
		const part = phase - whole
		const seed = this.nth * 977 + 7741 + this.throws * 131
		const from = hashOf(seed, whole)
		return low + (high - low) * (from + (hashOf(seed, Number.increment(whole)) - from) * (part * part * (3 - 2 * part)))
	}

	// Place, half length, half width, angle, floor, side, up, bend, strength, and its own number if it has one.
	private dab(of: readonly number[]) {
		const [x = 0, y = 0, long = 0, wide = 0, angle = 0, floor = 0, side = 0, up = 0, bend = 0, strong = 1] = of
		const turn = 2 * Math.PI
		this.strokes[this.strokes.length] = [
			// The cloud goes straight to Float32. Decimal BigInt remainders cost a whole frame on a clock jump.
			positiveMod(x, turn),
			y,
			long,
			wide,
			angle,
			floor,
			0,
			of[10] ?? hashOf(this.nth, this.strokes.length * 12),
			half(side),
			half(up),
			bend,
			strong
		]
	}

	// One dome: a few big masses under one back, then puffs of every size along that back, in strokes that follow it.
	private dome(at: readonly [number, number, number, number], floor: number, low: number) {
		const w = at[2]
		const h = at[3]
		const s = this.r(0, 9)
		function back(x: number) {
			return (
				h *
				larger(0, 1 - Math.abs(x) ** 2.2) ** 0.62 *
				(0.8 + 0.13 * Math.sin(x * 3.1 + s) + 0.09 * Math.sin(x * 7.3 + s * 2))
			)
		}
		const masses = Array.makeBy(7, i => {
			const x = (i / 6 - 0.5) * 1.66 + this.r(-0.09, 0.09)
			const size = smaller(w * 0.36, back(x) * 0.62) * this.r(0.9, 1.1)
			return {size: size * 1.02, small: false, x: x * w, y: larger(size * 0.35, back(x) - size)}
		})
		const puffs = Array.makeBy(13, () => {
			const x = Number.decrement(this.r() * 2) * 0.97
			const size = w * (this.r() < 0.3 ? this.r(0.15, 0.22) : this.r(0.05, 0.12))
			return {size, small: true, x: x * w, y: larger(size * 0.4, back(x) - size * this.r(0.35, 0.9))}
		})
		// Every lump gets its strokes first and its turn after: two that change places keep their own.
		const lumps = Array.map([...masses, ...puffs], lump => this.lump(at, floor, {...lump, low}))
		// The shade first, one wide body down to the foot, so that nothing hangs in rows under the lumps.
		for (const lump of lumps) {
			if (!lump.small) this.dab(lump.shade)
		}
		const inTurn = Array.sortWith(
			lumps,
			lump => Tuple.make(lump.small ? 1 : 0, -lump.y),
			Order.Tuple([Number.Order, Number.Order])
		)
		for (const lump of inTurn) {
			for (const stroke of lump.own) this.dab(stroke)
		}
	}

	private lump(
		at: readonly [number, number, number, number],
		floor: number,
		of: {readonly low: number; readonly size: number; readonly small: boolean; readonly x: number; readonly y: number}
	) {
		const x = at[0] + of.x
		const y = at[1] + of.y
		const nx = of.x / at[2]
		const ny = smaller(1, of.y / at[3]) * 1.5 - 0.62 + of.low
		this.lumps = Number.increment(this.lumps)
		const seed = hashOf(this.nth * 31 + 5, this.lumps)
		const shade = of.small
			? []
			: [
					x,
					at[1] + of.y * 0.45,
					of.size * 1.5,
					larger(of.size * 0.6, of.y * 0.62),
					this.r(-0.05, 0.05),
					floor,
					nx * 0.5,
					-0.62 + of.low * 2 + this.r(-0.12, 0.12),
					0,
					1,
					seed
				]
		const leans = this.r(-0.2, 0.2)
		const strokes = Array.makeBy(of.small ? 4 : 8, j => {
			const a = 0.05 + ((j + this.r(0.1, 0.9)) / (of.small ? 4 : 8)) * (Math.PI - 0.1)
			const far = of.size * this.r(0.48, 0.7)
			const long = of.size * this.r(0.36, 0.66)
			return [
				x + Math.cos(a) * far,
				y + Math.sin(a) * far * 0.9,
				long,
				of.size * this.r(0.18, 0.36),
				a + Math.PI / 2 + this.r(-0.2, 0.2),
				floor + this.r(-0.006, 0.01),
				nx * 0.75 + Math.cos(a) * 0.45 + this.r(-0.15, 0.15),
				ny * 0.8 + Math.sin(a) * 0.62 - 0.12 + this.r(-0.18, 0.18),
				this.r(0.1, 0.28),
				1,
				(seed + j * 0.13) % 1
			]
		})
		// Its light first, which runs out downwards.
		return {
			own: [[x, y, of.size * 0.98, of.size * 0.86, leans, floor, nx * 0.8, ny + 0.1, 0, 2, seed], ...strokes],
			shade,
			small: of.small,
			y: of.y
		} satisfies Lump
	}

	private foot(x: number, y: number, w: number) {
		for (const _ of Array.range(0, 10)) {
			const off = this.r(-0.95, 0.95)
			this.dab([
				x + off * w,
				y + this.r(0.004, 0.05) * (1.1 - Math.abs(off) * 0.6),
				w * this.r(0.1, 0.3),
				this.r(0.009, 0.022),
				this.r(-0.03, 0.03),
				y + this.r(-0.01, 0.012),
				this.r(-0.3, 0.3) + off * 0.4,
				-0.9 + this.r(0, 0.5),
				0,
				0.9
			])
		}
	}

	// Domes one behind the other: the high ones first, each a little to a side.
	private heap(at: readonly [number, number, number, number], domes: number, lean: number) {
		const [x, y, w, h] = at
		for (const i of Array.reverse(Array.range(1, domes))) {
			if (i < domes) {
				const share = i / domes
				const aside = x + lean * share * h + (i % 2 === 1 ? 1 : -1) * w * this.r(0.06, 0.16)
				this.dab([aside * 0.6 + x * 0.4, y + h * share * 0.52, w * 0.86, h * share * 0.58, 0, y, 0, -0.5])
				this.dome(
					[
						aside,
						y + h * share * 0.8,
						w * (1 - 0.42 * share) * this.r(0.85, 1.05),
						h * (1 - share * 0.8) * this.r(0.92, 1)
					],
					y,
					0.12
				)
			}
		}
		this.dome([x, y, w, domes > 1 ? h * 0.56 : h], y, 0)
		this.foot(x, y, w)
	}

	private long(at: readonly [number, number, number, number], count: number, slope: number) {
		for (const _ of Array.range(1, count)) {
			const off = this.r(-1, 1)
			this.dab([
				at[0] + off * at[2] * 0.55,
				at[1] + slope * off * at[2] * 0.55 + this.r(-1, 1) * at[3] * 1.6,
				at[2] * this.r(0.25, 0.62),
				at[3] * this.r(0.3, 1),
				slope + this.r(-0.035, 0.035),
				-1,
				this.r(-0.4, 0.4),
				this.r(-0.9, 0.9),
				this.r(-0.06, 0.06),
				this.r(0.75, 1)
			])
		}
	}

	private torn(x: number, y: number) {
		const size = 0.08
		for (const _ of Array.range(1, 6)) {
			this.dab([
				x + this.r(-1, 1) * size,
				y + this.r(-0.3, 0.3) * size,
				size * this.r(0.15, 0.5),
				size * this.r(0.05, 0.14),
				this.r(-0.22, 0.22),
				-1,
				this.r(-0.6, 0.6),
				this.r(-0.5, 0.9),
				this.r(-0.2, 0.2),
				this.r(0.8, 1)
			])
		}
	}
}

export function cloudStrokes(nth: number, seconds: number) {
	return Float32Array.from(Array.flatten(new Cloud(nth, seconds).strokes))
}
