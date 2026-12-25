// The giants along the way: the same for everybody, whoever broke what.
import {Array, MutableHashSet, Number, Option, pipe} from 'effect'

import type {Giant, GiantKind} from './giant.ts'
import {GIANTS} from './list.ts'
import {isTall} from './tall.ts'

import {standOn} from '#land/ground.ts'
import type {Ground, Stand, Stretch} from '#land/ground.ts'
import {LAND} from '#land/list.ts'

// What is gone of the giants, one number each: the giant's times this, and which part of it. Part 0 is the heart, and with it the whole giant.
export const PARTS = 16

// From the giant with this number on, these kinds on these shapes of land. `skip` are how many places that land has before its first.
export type Row = Stretch & {readonly first: number; readonly kinds: readonly GiantKind[]; readonly skip: number}

export class Crowd {
	readonly broke = MutableHashSet.empty<number>()
	private all: Giant[] = []
	private stands: Stand[] = []
	private rows: readonly [Row, ...Row[]] = [
		{first: 0, from: 0, hasTall: false, kinds: [GIANTS[0]], shapes: [LAND[0]], skip: 0}
	]
	private ahead = 0
	private readonly land: Ground

	constructor(land: Ground) {
		this.land = land
	}

	// Other giants or another land, `from` so many metres on. The giants before number `kept` stay as they are.
	line(rows: Array.NonEmptyReadonlyArray<Omit<Row, 'skip'>>, kept: number) {
		this.rows = Array.map(rows, row => ({
			...row,
			skip: Array.length(
				Array.unfold(0, n => (standOn(row, n).s < row.from ? Option.some([n, Number.increment(n)]) : Option.none()))
			)
		}))
		this.all = Array.take(this.all, kept)
		this.stands = Array.take(this.stands, kept)
	}

	private row(n: number) {
		return pipe(
			this.rows,
			Array.findLast(row => row.first <= n),
			Option.getOrElse(() => this.rows[0])
		)
	}

	private place(n: number) {
		const row = this.row(n)
		return standOn(row, n - row.first + row.skip)
	}

	private stand(n: number) {
		return (this.stands[n] ??= this.place(n))
	}

	private raise(n: number) {
		const row = this.row(n)
		const at = n - row.first + row.skip
		const giant = (row.kinds[at % row.kinds.length] ?? GIANTS[0]).giant(n, this.stand(n), this.land)
		if (row.hasTall && isTall(at)) giant.raise()
		for (const part of Array.range(1, Number.decrement(PARTS))) {
			if (MutableHashSet.has(this.broke, n * PARTS + part)) giant.lose(part)
		}
		return giant
	}

	get(n: number) {
		return (this.all[n] ??= this.raise(n))
	}

	next(s: number) {
		while (this.ahead > 0 && this.stand(Number.decrement(this.ahead)).s >= s) this.ahead -= 1
		while (this.stand(this.ahead).s < s) this.ahead += 1
		// One that walks may be on the other side of this place than where it stood.
		const before = this.ahead > 0 ? this.get(Number.decrement(this.ahead)) : this.get(this.ahead)
		if (before.s >= s) return before
		const here = this.get(this.ahead)
		return here.s < s ? this.get(Number.increment(this.ahead)) : here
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
		if (broken % PARTS > 0) this.all[Math.floor(broken / PARTS)]?.lose(broken % PARTS)
	}

	// Another game: every giant is whole.
	heal() {
		MutableHashSet.clear(this.broke)
		this.all = []
	}
}
