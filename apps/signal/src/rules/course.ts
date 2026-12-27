// The way through the air on the rope: one curve, and how far along it he is.
import {Array, Number} from 'effect'

import {exactHypot} from './exact.ts'
import {atNum, smaller} from './math.ts'
import type {Tape} from './tape.ts'
import {Vec} from './vector.ts'

const PARTS = 24
const NTHS = Array.range(1, PARTS)

export class Course {
	readonly from = new Vec()
	readonly bend = new Vec()
	readonly to = new Vec()
	// Metres in all, and metres done.
	all = 0
	done = 0
	private readonly ends = new Float64Array(1 + PARTS)
	private readonly was = new Vec()
	private readonly now = new Vec()

	get left() {
		return this.all - this.done
	}

	private point(out: Vec, t: number) {
		const u = 1 - t
		return out.put(
			u * u * this.from.x + 2 * u * t * this.bend.x + t * t * this.to.x,
			u * u * this.from.y + 2 * u * t * this.bend.y + t * t * this.to.y,
			u * u * this.from.z + 2 * u * t * this.bend.z + t * t * this.to.z
		)
	}

	// Begins it anew.
	measure() {
		this.point(this.was, 0)
		this.all = Array.reduce(NTHS, 0, (sum, nth) => {
			this.point(this.now, nth / PARTS)
			const end = sum + exactHypot(this.now.x - this.was.x, this.now.y - this.was.y, this.now.z - this.was.z)
			this.ends[nth] = end
			this.was.set(this.now)
			return end
		})
		this.done = 0
	}

	// Comes down somewhere else, as far along as he was.
	moveEnd(x: number, z: number) {
		const share = this.done / this.all
		this.bend.x += (x - this.to.x) / 2
		this.bend.z += (z - this.to.z) / 2
		this.to.x = x
		this.to.z = z
		this.measure()
		this.done = share * this.all
	}

	// Where he is on it.
	here(out: Vec) {
		const done = smaller(this.done, this.all)
		const nth = 1 + Array.takeWhile(NTHS, end => end < PARTS && atNum(this.ends, end) < done).length
		const before = atNum(this.ends, Number.decrement(nth))
		const part = atNum(this.ends, nth) - before
		return this.point(out, (Number.decrement(nth) + (done - before) / (part === 0 ? 1 : part)) / PARTS)
	}

	keep(tape: Tape) {
		for (const vec of [this.from, this.bend, this.to]) tape.vec(vec)
		this.all = tape.num(this.all)
		this.done = tape.num(this.done)
		tape.nums(this.ends)
	}
}
