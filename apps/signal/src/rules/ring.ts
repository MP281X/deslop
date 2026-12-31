// The last so many of something, each with the step it is from. A picture falls between two of them.
import {Array, Number} from 'effect'

import {clamp, smaller} from './math.ts'

export class Ring<One extends {tick: number}> {
	count = 0
	private head = -1
	private readonly all: readonly One[]
	private readonly nths: readonly number[]
	// The two around the step last asked for, and how far it is from the one to the other.
	from: One
	to: One
	share = 1

	constructor(size: number, make: () => One) {
		this.all = Array.makeBy(size, make)
		this.nths = Array.range(0, Number.decrement(size))
		this.from = make()
		this.to = this.from
	}

	clear() {
		this.count = 0
	}

	// To be written over: the oldest.
	next() {
		this.head = Number.increment(this.head) % this.all.length
		this.count = smaller(this.all.length, Number.increment(this.count))
		return this.newest
	}

	ago(nth: number) {
		return this.all[(this.head - nth + this.all.length) % this.all.length] ?? this.from
	}

	get newest() {
		return this.ago(0)
	}

	get oldest() {
		return this.ago(Number.decrement(this.count))
	}

	// Before the oldest it is the oldest, after the newest the newest.
	around(tick: number) {
		this.from = this.newest
		this.to = this.newest
		for (const nth of this.nths) {
			if (nth >= this.count) break
			this.from = this.ago(nth)
			if (this.from.tick <= tick) break
			this.to = this.from
		}
		this.share = this.from.tick < this.to.tick ? clamp((tick - this.from.tick) / (this.to.tick - this.from.tick)) : 1
	}
}
