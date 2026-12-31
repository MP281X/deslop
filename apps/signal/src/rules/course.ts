// The way through the air on the rope: one curve, and how far along it he is.
import {Array, Number} from 'effect'

import {larger} from './math.ts'
import type {Tape} from './tape.ts'
import {Vec} from './vector.ts'

const PARTS = 24

export class Course {
	readonly from = new Vec()
	readonly bend = new Vec()
	readonly to = new Vec()
	// Metres in all, metres done, and one over the metres of its tightest turn.
	all = 0
	done = 0
	tight = 0
	// The same as a share of the curve, which is not walked evenly.
	private share = 0
	private readonly run = new Vec()
	private readonly turn = new Vec()

	get left() {
		return this.all - this.done
	}

	private slope(t: number) {
		return this.run
			.scaled(this.bend, 2 - 4 * t)
			.add(this.from, 2 * Number.decrement(t))
			.add(this.to, 2 * t)
	}

	// Begins it anew.
	measure() {
		const speeds = Array.makeBy(PARTS, nth => {
			const speed = larger(1e-6, this.slope((nth + 0.5) / PARTS).length())
			this.turn.sum(this.from, this.bend, -2).add(this.to).scale(2)
			return {speed, tight: this.turn.cross(this.run, this.turn).length() / (speed * speed * speed)}
		})
		this.all = Number.sumAll(Array.map(speeds, one => one.speed / PARTS))
		this.tight = Array.reduce(speeds, 0, (most, one) => larger(most, one.tight))
		this.done = 0
		this.share = 0
	}

	// So many metres on, and where he is then.
	move(by: number, out: Vec) {
		const half = this.share + by / 2 / larger(1e-6, this.slope(this.share).length())
		this.share = by >= this.left ? 1 : this.share + by / larger(1e-6, this.slope(half).length())
		this.done += by
		const u = 1 - this.share
		return out
			.scaled(this.from, u * u)
			.add(this.bend, 2 * u * this.share)
			.add(this.to, this.share * this.share)
	}

	keep(tape: Tape) {
		for (const vec of [this.from, this.bend, this.to]) tape.vec(vec)
		this.all = tape.num(this.all)
		this.done = tape.num(this.done)
		this.share = tape.num(this.share)
		this.tight = tape.num(this.tight)
	}
}
