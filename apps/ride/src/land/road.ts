// Lands one after the other, without end. A land lasts four giants, each larger than the one before; the last stands on the border.
// All lands together are one round, always as long as the last one, so where giant n stands is worked out at once and nothing adds up.
import {Array, Number, Option, Order, Predicate, pipe} from 'effect'

import type {Stand, Start, Things, View, Way} from './ground.ts'
import {DRY, WIDE, bend, line, through, valley} from './land.ts'
import type {Knots, Laid, Land, Wind} from './land.ts'

import {TALL_RAMP, isTall} from '#giants/tall.ts'
import {hash, mix, smooth} from '#rig/space.ts'

// Giants in a land.
const PER = 4
// How many times larger than the one before each is.
const LARGER = 1.42
// How far off the middle a giant stands: the second of a land a little, the last ones so far that you have to steer.
const OFF = [5, 14] as const
// Stretches kept worked out: more than one sees.
const KEPT = 32
// The first giant; the hill behind a giant; and before the next one a tall hill to dive from, a low valley and a ramp to leave from. These are the same in every land.
const FIRST = 152
const AFTER = 40
const RUN = 198
// The bright band in the ground: how wide to each side, how far off the middle it winds, how soon it turns, and how much of it is missing. It ends where the run-up to a giant begins.
const BAND = {gaps: 0.22, out: [5, 15], stops: 146, turns: 62} as const
function runUp(ramp: number) {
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
const OPEN = runUp(18)
const TALL_OPEN = runUp(TALL_RAMP)

// From one giant to the next. The land's own ground lies from `from` to `to`, and rises or falls from `low` to `high`.
type Stretch = Things & {
	readonly end: number
	readonly first: number
	readonly from: number
	readonly laid: Laid
	readonly last: number
	readonly n: number
	readonly stand: Stand
	readonly start: number
	readonly to: number
	readonly view: View
	readonly wide: number
}

// Before every other giant a land has room for all it can do, before those in between for a taste of it.
function own(land: Land, nth: number) {
	return nth % 2 === 0 ? land.long : land.brief
}

// How long the first so many stretches of a land are, and how far they go down.
function lasts(land: Land, count = PER) {
	return count * (AFTER + RUN) + Math.ceil(count / 2) * land.long + Math.floor(count / 2) * land.brief
}
function falls(land: Land, count = PER) {
	const all = lasts(land) - PER * (AFTER + RUN)
	return (land.fall * (lasts(land, count) - count * (AFTER + RUN))) / all
}

// Where the band winds to by itself.
function winds(n: number) {
	return (hash(n * 5.3 + 2) > 0.5 ? 1 : -1) * mix(BAND.out[0], BAND.out[1], hash(n * 3.7 + 2))
}

export class Road implements Way {
	readonly hasWalls = true
	private readonly lands: Array.NonEmptyReadonlyArray<Land>
	private readonly round: number
	private readonly deep: number
	private readonly begin: number
	private readonly up: number
	private readonly stretches: Stretch[] = []
	private readonly hasTall: boolean
	private last = 0

	constructor(lands: Array.NonEmptyReadonlyArray<Land>, start: Start) {
		this.lands = lands
		this.hasTall = start.hasTall
		// So it lies that high where it begins, whatever the first land goes down until then.
		this.up = start.up + falls(lands[0], 1)
		this.begin = start.from + FIRST - lasts(lands[0], 1)
		this.round = Number.sumAll(Array.map(lands, land => lasts(land)))
		// What one land goes down the others climb again, so a round ends as high as it began.
		this.deep = Number.sumAll(Array.map(lands, land => falls(land)))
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

	// The nth land, how far along it begins, and how far down.
	private land(n: number) {
		const round = Math.floor(n / this.lands.length)
		const [before, after] = Array.splitAt(this.order(round), n % this.lands.length)
		return {
			down: round * this.deep - this.up + Number.sumAll(Array.map(before, land => falls(land))),
			land: Option.getOrElse(Array.head(after), () => this.lands[0]),
			start: this.begin + round * this.round + Number.sumAll(Array.map(before, land => lasts(land)))
		}
	}

	private standAt(n: number, s: number, ground: number) {
		const nth = n % PER
		const side = hash(n * 11 + 3) > 0.5 ? 1 : -1
		const far = mix(OFF[0], OFF[1], nth / Number.decrement(PER)) * mix(0.7, 1, hash(n * 17 + 2))
		return {
			isTall: this.hasTall && isTall(n),
			s: s - 4,
			size: LARGER ** nth,
			x: nth === 0 ? 0 : side * far,
			y: Number.increment(ground)
		} satisfies Stand
	}

	private lay(n: number) {
		const here = this.land(Math.floor(n / PER))
		const next = this.land(Number.increment(Math.floor(n / PER)))
		const nth = n % PER
		const long = own(here.land, nth)
		const start = here.start + lasts(here.land, nth)
		const from = start + AFTER
		const end = from + long + RUN
		const first = -here.down - falls(here.land, nth)
		const last = -here.down - falls(here.land, Number.increment(nth))
		const laid = here.land.lay(k => hash(n * 97.3 + k * 7.7 + 5), long)
		function ground(x: number, u: number) {
			return mix(first, last, smooth(0, long, u)) + laid.shape(x, u, from + u)
		}
		return {
			caps: Array.map(laid.caps, cap => ({r: cap.r, s: from + cap.u, x: cap.x, y: ground(cap.x, cap.u) + cap.up})),
			end,
			first,
			from,
			laid,
			last,
			n,
			pools: Array.map(laid.pools, pool => ({from: from + pool.from, level: first + pool.level, to: from + pool.to})),
			springs: Array.map(laid.springs, spring => ({r: spring.r, s: from + spring.u, x: spring.x})),
			stand: this.standAt(n, end, last),
			start,
			to: from + long,
			view: {ahead: next.land, behind: here.land, border: next.start + AFTER + 5},
			wide: here.land.wide,
			// A road of wind begins near the ground, swings over to the other side, and climbs out.
			winds: Array.map(laid.winds, wind => {
				const low = ground(wind.x, wind.u) + 13
				const at = from + wind.u
				return {
					from: at,
					to: at + wind.long,
					x: s => wind.x * Math.cos(((s - at) / wind.long) * Math.PI),
					y: s => low + wind.up * smooth(10, wind.long, s - at)
				} satisfies Wind
			})
		} satisfies Stretch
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

	// How much of the land's own ground is here: all of it between two giants, nothing around them.
	private inside(s: number) {
		const here = this.around(s)
		return smooth(here.from - 6, here.from + 50, s) * (1 - smooth(here.to - 50, here.to + 4, s))
	}

	base(s: number) {
		const here = this.around(s)
		return here.first === here.last ? here.first : mix(here.first, here.last, smooth(here.from, here.to, s))
	}

	height(x: number, s: number) {
		const here = this.around(s)
		const inside = this.inside(s)
		const base = this.base(s)
		if (inside === 1) return base + here.laid.shape(x, s - here.from, s)
		const giant = s < (here.from + here.to) / 2 ? here.start : here.end
		// The ramp belongs to that giant, also just behind it.
		const n = giant === here.end ? here.n : Number.decrement(here.n)
		const banks = this.hasTall && isTall(n) ? TALL_OPEN : OPEN
		const open = valley(line(banks, s - giant + bend(x, s)), x, s)
		return base + (inside > 0 ? mix(open, here.laid.shape(x, s - here.from, s), inside) : open)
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

	things(s: number) {
		return this.around(s)
	}

	sight(s: number) {
		const here = this.around(s)
		return [here, this.get(Number.increment(here.n)), this.get(here.n + 2)]
	}

	seam(s: number) {
		const here = this.around(s)
		return Option.match(here.laid.seam, {
			onNone: () => through(winds, BAND.turns, s),
			onSome: runs => {
				const inside = smooth(here.from, here.from + 50, s) * (1 - smooth(here.to - 60, here.to, s))
				const free = inside < 1 ? through(winds, BAND.turns, s) : 0
				return inside > 0 ? mix(free, runs(s - here.from), inside) : free
			}
		})
	}

	glow(s: number) {
		const here = this.around(s)
		const first = here.start + 62
		const stop = here.end - BAND.stops
		if (!Number.between(s, {maximum: stop, minimum: first})) return 0
		const n = Math.floor(s / (BAND.turns * 1.7))
		const at = s / (BAND.turns * 1.7) - n
		const gap = hash(n * 7.1 + 3) < BAND.gaps ? smooth(0, 0.12, at) * (1 - smooth(0.6, 0.72, at)) : 0
		const pool = Array.isReadonlyArrayNonEmpty(here.pools)
			? smooth(here.from + 4, here.from + 18, s) * (1 - smooth(here.to - 16, here.to - 2, s))
			: 0
		return smooth(first, first + 14, s) * (1 - smooth(stop - 14, stop, s)) * (1 - gap) * (1 - pool)
	}

	water(s: number) {
		for (const pool of this.around(s).pools) {
			if (s > pool.from && s < pool.to) return pool.level
		}
		return DRY
	}

	wide(s: number) {
		return mix(WIDE, this.around(s).wide, this.inside(s))
	}

	// Along the band, or where the land says there is something better.
	line(x: number, s: number) {
		const here = this.around(s)
		if (
			(here.caps.length + here.pools.length + here.winds.length === 0 || s < here.from - 20) &&
			this.glow(s + 16) > 0.5
		) {
			return Option.some(this.seam(s + 16))
		}
		return Number.between(s, {maximum: here.to - 70, minimum: here.from})
			? Option.some(here.laid.line(x, s - here.from))
			: Option.none()
	}

	homes(s: number) {
		const here = this.around(s)
		return !Number.between(s, {maximum: here.to - 60, minimum: here.from})
	}
}
