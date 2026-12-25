// Lands one after the other, without end. A land lasts eight giants, each a fifth bigger than the one before; the eighth stands on the border.
// All lands together are one round, always as long as the last one, so where giant n stands is worked out at once and nothing adds up.
import {Array, Number, Option, Order, Predicate, pipe} from 'effect'

import type {Stand, Start, View, Way} from './ground.ts'
import {bend, line, valley} from './land.ts'
import type {Knots, Land, Shape} from './land.ts'

import {TALL_RAMP, isTall} from '#giants/tall.ts'
import {hash, mix, smooth} from '#rig/space.ts'

// Giants in a land.
const PER = 8
// How far off the middle a giant stands: the second of a land a little, the last ones so far that you have to steer.
const OFF = [5, 14] as const
// Stretches kept worked out: more than one sees.
const KEPT = 32
// The first giant; the hill behind a giant; and before the next one a tall hill to dive from, a low valley and a ramp to leave from. These are the same in every land.
const FIRST = 152
const AFTER = 40
const RUN = 198
function open(ramp: number) {
	return [
		[-RUN, 3],
		[-152, 33],
		[-94, 0],
		[-50, ramp],
		[0, 1],
		[AFTER, 17],
		[AFTER + 60, 9]
	] satisfies Knots
}
const OPEN = open(18)
const TALL_OPEN = open(TALL_RAMP)

// From one giant to the next. The land's own ground lies from `from` to `to`.
type Stretch = {
	readonly end: number
	readonly from: number
	readonly n: number
	readonly shape: Shape
	readonly stand: Stand
	readonly start: number
	readonly to: number
	readonly view: View
}

function lasts(land: Land) {
	return AFTER + land.long + RUN
}

export class Road implements Way {
	private readonly lands: Array.NonEmptyReadonlyArray<Land>
	private readonly round: number
	private readonly begin: number
	private readonly stretches: Stretch[] = []
	private readonly hasTall: boolean
	private last = 0

	constructor(lands: Array.NonEmptyReadonlyArray<Land>, start: Start) {
		this.lands = lands
		this.hasTall = start.hasTall
		this.begin = start.from + FIRST - lasts(lands[0])
		this.round = Number.sumAll(Array.map(lands, land => PER * lasts(land)))
	}

	// Every land once, after the first round mixed.
	private mixed(round: number) {
		return pipe(
			this.lands,
			Array.map((land, n) => ({key: round < 1 ? n : hash(round * 31 + n), land})),
			Array.sortWith(card => card.key, Order.Number),
			Array.map(card => card.land)
		)
	}

	// ... and never the same twice in a row.
	private order(round: number) {
		const lands = this.mixed(round)
		const [first, second, ...rest] = lands
		return Predicate.isNotUndefined(first) &&
			Predicate.isNotUndefined(second) &&
			Option.contains(Array.last(this.mixed(Number.decrement(round))), first)
			? [second, first, ...rest]
			: lands
	}

	// The nth land, and how far along it begins.
	private land(n: number) {
		const round = Math.floor(n / this.lands.length)
		const [before, after] = Array.splitAt(this.order(round), n % this.lands.length)
		const start = this.begin + round * this.round + Number.sumAll(Array.map(before, land => PER * lasts(land)))
		return {land: Option.getOrElse(Array.head(after), () => this.lands[0]), start}
	}

	private standAt(n: number, s: number) {
		const nth = n % PER
		const side = hash(n * 11 + 3) > 0.5 ? 1 : -1
		const far = mix(OFF[0], OFF[1], nth / 7) * mix(0.7, 1, hash(n * 17 + 2))
		return {
			isTall: this.hasTall && isTall(n),
			s: s - 4,
			size: 1.163 ** nth,
			x: nth === 0 ? 0 : side * far,
			y: 1
		} satisfies Stand
	}

	private lay(n: number) {
		const nth = Math.floor(n / PER)
		const here = this.land(nth)
		const next = this.land(Number.increment(nth))
		const from = here.start + (n % PER) * lasts(here.land)
		return {
			end: from + lasts(here.land),
			from: from + AFTER,
			n,
			shape: here.land.lay(k => hash(n * 97.3 + k * 7.7 + 5)),
			stand: this.standAt(n, from + lasts(here.land)),
			start: from,
			to: from + AFTER + here.land.long,
			view: {ahead: next.land, behind: here.land, border: next.start + AFTER + 5}
		}
	}

	private get(n: number) {
		const kept = this.stretches[n % KEPT]
		if (kept?.n === n) return kept
		const laid = this.lay(n)
		this.stretches[n % KEPT] = laid
		return laid
	}

	// The stretch here: from the last one asked for, or from the start of this round.
	private around(s: number) {
		if (Math.abs(s - this.get(this.last).start) > this.round) {
			this.last = Number.max(0, Math.floor((s - this.begin) / this.round)) * PER * this.lands.length
		}
		while (this.get(this.last).end <= s) this.last += 1
		while (this.last > 0 && this.get(this.last).start > s) this.last -= 1
		return this.get(this.last)
	}

	height(x: number, s: number) {
		const here = this.around(s)
		const soft = Number.min(50, (here.to - here.from) / 10)
		const own = smooth(here.from - 6, here.from + soft, s) * (1 - smooth(here.to - soft, here.to + 4, s))
		const giant = s < here.from + soft ? here.start : here.end
		// The ramp belongs to that giant, also just behind it.
		const n = giant === here.end ? here.n : Number.decrement(here.n)
		const banks = this.hasTall && isTall(n) ? TALL_OPEN : OPEN
		const around = own < 1 ? valley(line(banks, s - giant + bend(x, s)), x, s) : 0
		return own > 0 ? mix(around, here.shape(x, s - here.from, s), own) : around
	}

	next(s: number) {
		return this.around(s).stand.s < s ? Number.increment(this.last) : this.last
	}

	stand(n: number) {
		return this.get(n).stand
	}

	view(s: number) {
		return this.around(s).view
	}
}
