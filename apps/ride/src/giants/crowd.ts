// The giants along the way: the same for everybody, whoever broke what.
import {Array, MutableHashSet, Number, Option, pipe} from 'effect'

import type {Giant, GiantKind} from './giant.ts'
import {GIANTS} from './list.ts'

import type {Ground} from '#land/ground.ts'

// What is gone of the giants, one number each: the giant's times this, and which part of it. Part 0 is the heart, and with it the whole giant.
export const PARTS = 16

// From the giant with this number on, these kinds take turns, counted from the first giant of the land.
export type Row = {readonly first: number; readonly from: number; readonly kinds: readonly GiantKind[]}

// Giants kept standing: more than all riders together have around them.
const KEPT = 32

export class Crowd {
	readonly broke = MutableHashSet.empty<number>()
	private all: readonly Giant[] = []
	private rows: readonly Row[] = []
	private readonly land: Ground

	constructor(land: Ground) {
		this.land = land
	}

	// Other giants or another land. The giants before number `kept` stay as they are.
	line(rows: readonly Row[], kept: number) {
		this.rows = rows
		this.all = Array.filter(this.all, giant => giant.n < kept)
	}

	private raise(n: number) {
		const giant = pipe(
			this.rows,
			Array.findLast(row => row.first <= n),
			Option.flatMap(row => Array.get(row.kinds, (n - row.from) % row.kinds.length)),
			Option.getOrElse(() => GIANTS[0])
		).giant(n, this.land.stand(n), this.land)
		for (const part of Array.range(1, Number.decrement(PARTS))) {
			if (MutableHashSet.has(this.broke, n * PARTS + part)) giant.lose(part)
		}
		return giant
	}

	get(n: number) {
		for (const giant of this.all) if (giant.n === n) return giant
		const raised = this.raise(n)
		this.all = Array.takeRight([...this.all, raised], KEPT)
		return raised
	}

	next(s: number) {
		const ahead = this.land.next(s)
		// One that walks may be on the other side of this place than where it stood.
		const before = this.get(Number.max(0, Number.decrement(ahead)))
		if (before.s >= s) return before
		const here = this.get(ahead)
		return here.s < s ? this.get(Number.increment(ahead)) : here
	}

	// Which giant and which part of it a number means.
	read(broken: number) {
		return {giant: this.get(Math.floor(broken / PARTS)), part: broken % PARTS}
	}

	isBroken(giant: Giant, part = 0) {
		return MutableHashSet.has(this.broke, giant.n * PARTS) || MutableHashSet.has(this.broke, giant.n * PARTS + part)
	}

	// That is gone now, whether somebody sees it or not.
	take(broken: number) {
		MutableHashSet.add(this.broke, broken)
		for (const giant of this.all) {
			if (giant.n === Math.floor(broken / PARTS) && broken % PARTS > 0) giant.lose(broken % PARTS)
		}
	}

	// Another game: every giant is whole.
	heal() {
		MutableHashSet.clear(this.broke)
		this.all = []
	}
}
