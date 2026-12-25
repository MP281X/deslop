// The way as it was at first: the meadow, on and on, with giants all of one size.
import {Number} from 'effect'

import type {Stand, Start, Trail, View} from './ground.ts'
import {bend, valley} from './land.ts'
import {meadow} from './meadow.ts'

import {TALL_RAMP, isTall} from '#giants/tall.ts'
import {hash, mix} from '#rig/space.ts'
import {VariantId} from '#room/contract.ts'

// Even knots are valleys, odd ones peaks. Every eighth valley has a giant in it, and the two hills before it are its run-up: a tall one to dive from, a ramp to leave from.
const EVERY = 8
const FIRST = 4
// By a knot's role: 0 the giant's valley, 5 the tall hill, 6 the low valley, 7 the ramp.
const APART = [50, 40, 38, 38, 38, 46, 58, 44]
const HIGH = [1, 17, 2, 19, 3, 33, 0, 18]

class Knots {
	private readonly places: number[]
	private readonly heights = [6, 33]
	private readonly stands: Stand[] = []
	private count = 2
	private ahead = 0
	private last = 0

	private readonly hasTall: boolean

	constructor(start: Start) {
		this.places = [start.from - 70, start.from]
		this.hasTall = start.hasTall
	}

	private isTall(n: number) {
		return this.hasTall && isTall(n)
	}

	place(index: number) {
		while (this.count <= index) this.grow(this.count)
		return this.places[index] ?? 0
	}

	profile(s: number) {
		if (s <= this.place(0)) return this.heights[0] ?? 0
		while (this.place(Number.increment(this.last)) <= s) this.last += 1
		while (this.last > 0 && this.place(this.last) > s) this.last -= 1
		const from = this.place(this.last)
		const share = (s - from) / (this.place(Number.increment(this.last)) - from)
		return mix(
			this.heights[this.last] ?? 0,
			this.heights[Number.increment(this.last)] ?? 0,
			(1 - Math.cos(share * Math.PI)) / 2
		)
	}

	stand(n: number) {
		return (this.stands[n] ??= {isTall: this.isTall(n), s: this.place(FIRST + n * EVERY) - 4, size: 1, x: 0, y: 1})
	}

	next(s: number) {
		while (this.ahead > 0 && this.stand(Number.decrement(this.ahead)).s >= s) this.ahead -= 1
		while (this.stand(this.ahead).s < s) this.ahead += 1
		return this.ahead
	}

	private grow(n: number) {
		const role = (((n - FIRST) % EVERY) + EVERY) % EVERY
		const odd = role > 0 && role < 5
		const further = role > 1 && odd ? (hash(1 + n * 3) - 0.5) * 14 : 0
		const range = n % 2 === 1 ? 8 : 4
		const higher = odd ? (hash(n * 7 + 2) - 0.5) * range : 0
		this.places[n] = (this.places[Number.decrement(n)] ?? 0) + (APART[role] ?? 0) + further
		const isLow = role === 7 && this.isTall(Number.increment(n - FIRST) / EVERY)
		this.heights[n] = isLow ? TALL_RAMP : (HIGH[role] ?? 0) + higher
		this.count += 1
	}
}

// It ends nowhere.
const VIEW: View = {ahead: meadow, behind: meadow, border: 1e9}

export const hills: Trail = {
	begin: start => {
		const knots = new Knots(start)
		return {
			height: (x, s) => valley(knots.profile(s + bend(x, s)), x, s),
			next: s => knots.next(s),
			stand: n => knots.stand(n),
			view: () => VIEW
		}
	},
	id: VariantId.make('hills'),
	name: 'Hills'
}
