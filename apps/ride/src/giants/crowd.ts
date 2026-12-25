// The giants along the way: the same for everybody, whoever broke what.
import {Array, MutableHashSet, Number, Option, pipe} from 'effect'

import type {Giant, GiantKind} from './giant.ts'
import {GIANTS} from './list.ts'

import type {Ground} from '#land/ground.ts'
import {hash} from '#rig/space.ts'

// From the giant with this number on, these kinds.
export type Row = {readonly first: number; readonly kinds: readonly GiantKind[]}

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
		const kinds = pipe(
			this.rows,
			Array.findLast(row => row.first <= n),
			Option.match({onNone: () => GIANTS, onSome: row => row.kinds})
		)
		return (kinds[Math.floor(hash(n * 11 + 5) * kinds.length)] ?? GIANTS[0]).giant(n, this.land.stand(n))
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

	isBroken(giant: Giant) {
		return MutableHashSet.has(this.broke, giant.n)
	}
}
