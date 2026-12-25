// The land under everybody. Pure numbers, the same on every machine.
import {Array, Number, Option, Predicate, pipe} from 'effect'

import type {Cap, Land, Spring, Wind} from './land.ts'

import type {Variant} from '#game/variant.ts'
import {clamp, mix, smooth} from '#rig/space.ts'

// How long the land behind stays in sight.
const BEHIND = 420
// How far one sees, and from where on a border is out of the picture.
const SIGHT = 640
const PASSED = 12
// Over so many metres one way flows into the next.
export const SEAM = 64

// Where a giant stands: along the way, across it, how high the ground is there, how many times life-size it is, and whether it is too tall for one.
export type Stand = {
	readonly isTall: boolean
	readonly s: number
	readonly size: number
	readonly x: number
	readonly y: number
}

// The land behind and the land ahead, and how far along the one gives way to the other.
export type View = {readonly ahead: Land; readonly behind: Land; readonly border: number}

// Water that stands so high, from one place to another.
export type Pool = {readonly from: number; readonly level: number; readonly to: number}

// What there is between two giants: soft caps, water with white springs in it, roads of wind.
export type Things = {
	readonly caps: readonly Cap[]
	readonly pools: readonly Pool[]
	readonly springs: readonly Spring[]
	readonly winds: readonly Wind[]
}

// A way without end. All of it follows from the numbers it is asked with, so whoever joins late knows the same place at once.
export type Way = {
	// How far the whole land lies above or below the very first one.
	readonly base: (s: number) => number
	// How much of the bright band there is, 0 to 1, and below how far across it runs.
	readonly glow: (s: number) => number
	// Whether the way down a side wall gives speed.
	readonly hasWalls: boolean
	// How high it is x across and s along.
	readonly height: (x: number, s: number) => number
	// Whether an idle thumb is brought back in front of the giant.
	readonly homes: (s: number) => boolean
	// How far across a good rider goes from x, if there is something better than straight for the giant.
	readonly line: (x: number, s: number) => Option.Option<number>
	// The number of the first giant from here on.
	readonly next: (s: number) => number
	readonly seam: (s: number) => number
	// What there is around here, and all of it one sees from here, the nearest first.
	readonly sight: (s: number) => readonly Things[]
	readonly stand: (n: number) => Stand
	readonly things: (s: number) => Things
	readonly view: (s: number) => View
	// How high water stands here, far below everything where there is none.
	readonly water: (s: number) => number
	// How far across one gets.
	readonly wide: (s: number) => number
}

// So many metres along and so high up a way begins. With `hasTall` some of its giants are too tall for one, and have no ramp before them.
export type Start = {readonly from: number; readonly hasTall: boolean; readonly up: number}

// What the menu offers.
export type Trail = Variant & {readonly begin: (start: Start) => Way}

// From there on this way, its first giant with this number.
export type Begun = Start & {readonly first: number; readonly trail: Trail}
export type Stretch = Begun & {readonly view: View; readonly way: Way}

export class Ground {
	stretches: Array.NonEmptyReadonlyArray<Stretch>

	constructor(trail: Trail) {
		const start = {from: 0, hasTall: false, up: 0}
		const way = trail.begin(start)
		this.stretches = [{...start, first: 0, trail, view: way.view(0), way}]
	}

	// One that lies there already stays as it is.
	private begin(begun: Begun) {
		return pipe(
			this.stretches,
			Array.findFirst(
				old =>
					old.trail === begun.trail &&
					old.from === begun.from &&
					old.first === begun.first &&
					old.hasTall === begun.hasTall
			),
			Option.match({onNone: () => begun.trail.begin(begun), onSome: old => old.way})
		)
	}

	lay(begun: Array.NonEmptyReadonlyArray<Begun>) {
		const ways = Array.map(begun, one => this.begin(one))
		this.stretches = Array.map(begun, (one, n) => {
			const way = ways[n] ?? ways[0]
			const before = (ways[Number.decrement(n)] ?? way).view(one.from)
			const behind = one.from < before.border ? before.behind : before.ahead
			return {...one, view: {ahead: way.view(one.from).behind, behind, border: one.from + SEAM / 2}, way}
		})
	}

	// From where on it is another land than `old`.
	since(old: readonly Stretch[]) {
		const was = Array.dropWhile(old, one => one.way !== this.stretches[0].way)
		if (Array.isReadonlyArrayEmpty(was)) return -Infinity
		const same = Array.takeWhile(this.stretches, (one, n) => was[n]?.way === one.way).length
		return Number.min(this.stretches[same]?.from ?? Infinity, was[same]?.from ?? Infinity)
	}

	private place(s: number, n = Number.decrement(this.stretches.length)): number {
		return n > 0 && (this.stretches[n]?.from ?? 0) > s ? this.place(s, Number.decrement(n)) : n
	}

	private way(n: number) {
		return (this.stretches[n] ?? this.stretches[0]).way
	}

	height(x: number, s: number) {
		const n = this.place(s)
		const here = this.way(n).height(x, s)
		const from = this.stretches[n]?.from ?? 0
		if (n === 0 || s >= from + SEAM) return here
		return mix(this.way(Number.decrement(n)).height(x, s), here, smooth(from, from + SEAM, s))
	}

	base(s: number) {
		return this.way(this.place(s)).base(s)
	}

	glow(s: number) {
		return this.way(this.place(s)).glow(s)
	}

	hasWalls(s: number) {
		return this.way(this.place(s)).hasWalls
	}

	homes(s: number) {
		return this.way(this.place(s)).homes(s)
	}

	line(x: number, s: number) {
		return this.way(this.place(s)).line(x, s)
	}

	seam(s: number) {
		return this.way(this.place(s)).seam(s)
	}

	things(s: number) {
		return this.way(this.place(s)).things(s)
	}

	// The water of the land before lasts until the ground has risen out of it.
	water(s: number) {
		const n = this.place(s)
		const here = this.way(n).water(s)
		if (n === 0 || s >= (this.stretches[n]?.from ?? 0) + SEAM) return here
		return Number.max(here, this.way(Number.decrement(n)).water(s))
	}

	wide(s: number) {
		const n = this.place(s)
		const here = this.way(n).wide(s)
		const from = this.stretches[n]?.from ?? 0
		if (n === 0 || s >= from + SEAM) return here
		return mix(this.way(Number.decrement(n)).wide(s), here, smooth(from, from + SEAM, s))
	}

	// What lies ahead, up to where another land begins, and then what that one has.
	sight(s: number) {
		const n = this.place(s)
		const seen = this.way(n).sight(s)
		const next = this.stretches[Number.increment(n)]
		if (Predicate.isUndefined(next)) return seen
		return [
			...Array.map(
				seen,
				things =>
					({
						caps: Array.filter(things.caps, cap => cap.s < next.from),
						pools: pipe(
							things.pools,
							Array.filter(pool => pool.from < next.from),
							Array.map(pool => ({...pool, to: Number.min(pool.to, next.from + SEAM)}))
						),
						springs: Array.filter(things.springs, spring => spring.s < next.from),
						winds: Array.filter(things.winds, wind => wind.from < next.from)
					}) satisfies Things
			),
			...next.way.sight(next.from)
		]
	}

	// How steep it is along the way, and across it.
	slope(x: number, s: number) {
		return (this.height(x, s + 0.4) - this.height(x, s - 0.4)) / 0.8
	}

	lean(x: number, s: number) {
		return (this.height(x + 0.4, s) - this.height(x - 0.4, s)) / 0.8
	}

	// The number of the first giant from here on.
	next(s: number) {
		const n = this.place(s)
		return Number.min(
			(this.stretches[n]?.first ?? 0) + this.way(n).next(s),
			this.stretches[Number.increment(n)]?.first ?? Infinity
		)
	}

	private begun(n: number) {
		return pipe(
			this.stretches,
			Array.findLast(one => one.first <= n),
			Option.getOrElse(() => this.stretches[0])
		)
	}

	stand(n: number) {
		const here = this.begun(n)
		return here.way.stand(n - here.first)
	}

	// How many giants of its land stand before this one.
	nth(n: number) {
		return n - this.begun(n).first
	}

	// The two lands around the first border from here on.
	private pair(s: number) {
		const n = this.place(s)
		const view = this.way(n).view(s)
		const next = this.stretches[Number.increment(n)]?.view ?? view
		return next.border < view.border ? next : view
	}

	private after(view: View) {
		return this.pair(Number.increment(view.border))
	}

	// How long these two are shown: for a while behind the border, or until the next one comes into sight.
	private until(view: View) {
		return view.border + clamp(this.after(view).border - SIGHT - view.border, PASSED, BEHIND)
	}

	// What one sees from here.
	view(s: number, first = this.pair(s - BEHIND)): View {
		return s > first.border + PASSED && s > this.until(first) ? this.view(s, this.after(first)) : first
	}

	// How much of the sky is the next land's by now.
	turned(s: number) {
		const view = this.view(s)
		return s < view.border - 40 ? 0 : smooth(view.border - 40, Number.min(view.border + 330, this.until(view)), s)
	}

	// The land one rides on here.
	here(s: number) {
		const view = this.way(this.place(s)).view(s)
		return s < view.border ? view.behind : view.ahead
	}
}
