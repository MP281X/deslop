// On which side of a torn cut a ball lies: how far the rim can reach at each step along the blade, by the same sums as in
// the shader. Its finest noise is not read here, it is a margin.
import {Array, Number, Predicate, pipe} from 'effect'

import {Side} from './lying.ts'

import {atNum, ease, forRange, leastOf, mostOf, smaller} from '#rules/math.ts'

// Steps along the blade, and how long one is on the glass.
const STEPS = 128
const LONG = 0.25
// Points looked at in one step.
const FINE = 4
// What the noise that is not read can add.
const REST = 0.52 + 0.05 + 0.245 + 0.11

// How far ink reaches from the blade, on its two sides.
type Rim = {readonly high: Float32Array; readonly low: Float32Array}

function widthOf(share: number) {
	return share * (2.44 + 4.18 * share * share + 32 * share ** 18)
}

export class CutSides {
	private readonly noise: Uint8Array
	private readonly rims: readonly Rim[] = [
		{high: new Float32Array(STEPS), low: new Float32Array(STEPS)},
		{high: new Float32Array(STEPS), low: new Float32Array(STEPS)}
	]
	private readonly strike: Float32Array
	private x = 0
	private y = 0

	constructor(strike: Float32Array, noise: Uint8Array) {
		this.strike = strike
		this.noise = noise
	}

	private texel(x: number, y: number, channel: number) {
		return atNum(this.noise, (((y % 256) + 256) % 256) * 1024 + (((x % 256) + 256) % 256) * 4 + channel) / 255
	}

	private grain(u: number, v: number, channel: number) {
		const x = Math.floor(u - 0.5)
		const y = Math.floor(v - 0.5)
		const a = u - 0.5 - x
		const b = v - 0.5 - y
		const top = this.texel(x, y, channel) * (1 - a) + this.texel(Number.increment(x), y, channel) * a
		const next = Number.increment(y)
		const low = this.texel(x, next, channel) * (1 - a) + this.texel(Number.increment(x), next, channel) * a
		return top * (1 - b) + low * b - 0.5
	}

	// How far the rim lies from the blade at a place along it.
	private reach(along: number, share: number, side: number) {
		const far = Math.abs(along)
		const run = ease(((share * 44 - far) / (0.72 + share * 8) - 0.04) / 0.96)
		const wide = widthOf(share) * (side === 1 ? 1.09 : 0.91) * run
		const play = smaller(0.64 + 0.07 * far, wide * 0.6)
		const off = side === 1 ? 17.3 : 27
		const u = along * 0.91 + off
		const v = Math.log(far + 0.6) * 2.1 + off
		return wide - 0.018 - (1 - run) * 1.84 + play * (this.grain(u, v, 0) * 1.35 + this.grain(u * 3.7, v * 3.7, 1) * 0.9)
	}

	private blade(word: number) {
		return atNum(this.strike, word)
	}

	// Before each picture in which the cut is open.
	read(paint: number) {
		const share = this.blade(15) < 0 ? 1 - paint : paint
		this.x = this.blade(0) * this.blade(2) + this.blade(4) * this.blade(6) + this.blade(8) * this.blade(10)
		this.y = this.blade(1) * this.blade(2) + this.blade(5) * this.blade(6) + this.blade(9) * this.blade(10)
		forRange(0, 2, side => {
			const rim = this.rims[side]
			if (Predicate.isUndefined(rim)) return
			const reaches = Array.makeBy(Number.increment(STEPS * FINE), nth =>
				this.reach((nth / FINE - STEPS / 2) * LONG, share, side)
			)
			forRange(0, STEPS, step => {
				const near = pipe(reaches, Array.drop(step * FINE), Array.take(Number.increment(FINE)))
				const far = Math.abs((step + 0.5 - STEPS / 2) * LONG) + LONG
				const fine = 0.225 * smaller(0.64 + 0.07 * far, widthOf(share) * 0.65)
				rim.low[step] = leastOf(near) - REST - fine
				rim.high[step] = mostOf(near) + REST + fine
			})
		})
	}

	// Where a ball of the world lies.
	side(x: number, y: number, z: number, radius: number) {
		const deep = -(this.blade(2) * x + this.blade(6) * y + this.blade(10) * z + this.blade(14))
		if (deep - radius < 0.7) return Side.Across
		const u = (this.blade(0) * x + this.blade(4) * y + this.blade(8) * z + this.blade(12)) / deep
		const v = (this.blade(1) * x + this.blade(5) * y + this.blade(9) * z + this.blade(13)) / deep
		const wide = (7 * radius * Math.hypot(1, u + this.x, v + this.y)) / (deep - radius)
		const right = u * 7 + 0.01
		const up = Number.increment(v * 7)
		const off = 0.825 * right - 0.565 * up
		const along = 0.565 * right + 0.825 * up
		const from = Math.floor((along - wide) / LONG) + STEPS / 2
		const to = Math.floor((along + wide) / LONG) + STEPS / 2
		if (from < 0 || to >= STEPS) return Side.Across
		const ink = this.blade(15) < 0 ? Side.Ink : Side.Paint
		const whole = {inside: true, outside: Math.abs(off) > wide}
		forRange(0, 2, nth => {
			const rim = this.rims[nth]
			// It touches only the rim on its own side of the blade, or both.
			if (Predicate.isUndefined(rim) || (nth === 0 ? off - wide > 0 : off + wide < 0)) return
			forRange(from, Number.increment(to), step => {
				if (atNum(rim.low, step) < Math.abs(off) + wide) whole.inside = false
				if (atNum(rim.high, step) > Math.abs(off) - wide) whole.outside = false
			})
		})
		if (whole.inside) return ink
		return whole.outside ? Side.Ink - ink : Side.Across
	}
}
