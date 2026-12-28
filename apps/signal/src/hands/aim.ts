// What the hook would take if the thumb came down now: an enemy, or the edge nearest to the middle of the picture of a top
// that sticks out over him or lies across a gap.
import {Array, Predicate, MutableRef, Number, Option, Order, Result, pipe} from 'effect'

import {Tops} from './tops.ts'
import type {Lip, Place} from './tops.ts'

import type {Fighter} from '#rules/fighter.ts'
import {Hook} from '#rules/hook.ts'
import type {Land} from '#rules/land.ts'
import {clamp, forRange, larger, smaller} from '#rules/math.ts'
import {REACH, edgeOf} from '#rules/roofs.ts'
import type {Hold} from '#rules/roofs.ts'
import type {Solid} from '#rules/solid.ts'
import {Vec} from '#rules/vector.ts'
import {ACTORS, FRIENDS} from '#rules/wire.ts'

// Metres along an edge from the place nearest to the middle of the picture.
const BESIDE = [0, 1.3, -1.3, 2.6, -2.6, 3.9, -3.9] as const

const SLOTS = Array.range(FRIENDS, Number.decrement(ACTORS))
// Where he looks from. Pitch is above 0 when he looks up.
export type Sighting = {
	readonly eye: Vec
	readonly lock: number
	readonly now: number
	readonly pitch: number
	// Whether a point is in the picture.
	readonly shows: (at: Vec) => boolean
	readonly yaw: number
}

export type Aimed = {
	// The edge is above the picture, so the sign is on the wall below it.
	readonly below: boolean
	readonly hold: Hold
	// Where its sign sits.
	readonly sign: Vec
	readonly solid: Option.Option<Solid>
}

type View = Sighting & {readonly wide: boolean; readonly x: number; readonly z: number}
export type Pick = {
	readonly at: Vec
	readonly away: number
	readonly edge: Lip
	readonly kept: boolean
	readonly place: Place
}
type Choice = {readonly best: Option.Option<Aimed>; readonly least: number}

function turn(from: View, at: Vec) {
	const x = at.x - from.eye.x
	const z = at.z - from.eye.z
	return (
		Math.atan2(Math.abs(x * from.z - z * from.x), x * from.x + z * from.z) +
		Math.abs(Math.atan2(at.y - from.eye.y, Math.hypot(x, z)) - from.pitch - 0.16) * 0.3
	)
}

function freshWay() {
	return {at: 0, edge: Option.none<Lip>(), from: new Vec(), nth: 0, place: Option.none<Place>()}
}
class Search {
	readonly free
	constructor(free: ReturnType<typeof freshWay>) {
		this.free = free
	}
	readonly from = new Vec()
	nth = 0
	place = Option.none<Place>()
	reset() {
		this.place = Option.none()
	}
	begin(place: Place, at: Vec) {
		if (!Option.contains(this.place, place) || at.distance(this.from) >= 0.6) {
			this.place = Option.some(place)
			this.from.set(at)
			this.nth = 0
		}
	}
	next() {
		this.nth += 1
	}
	again() {
		this.nth = larger(0, Number.decrement(this.nth))
	}
}

export type Scratch = {readonly pick: Pick; since: number}

export class Aim {
	private readonly hook: Hook
	private readonly land: Land
	private readonly me: Fighter
	private readonly foe: (slot: number) => Option.Option<Fighter>
	private readonly tops: Tops
	private readonly here = new Vec()
	private readonly shoulder = new Vec()
	private readonly chase = {at: 0, foe: Option.none<Fighter>(), ok: false}
	private readonly ahead = new Search(freshWay())
	private readonly around = new Search(this.ahead.free)
	private readonly spare = new Search(freshWay())
	private turns = 0
	others: readonly Scratch[] = []
	private was = Option.none<Aimed>()
	constructor(me: Fighter, land: Land, foe: (slot: number) => Option.Option<Fighter>, tops = new Tops(land)) {
		this.hook = new Hook(me, land, foe)
		this.land = land
		this.me = me
		this.foe = foe
		this.tops = tops
	}

	ready(radius: number, steps: number) {
		return this.tops.make(this.me.place.x, this.me.place.z, radius, steps)
	}

	look(from: Sighting) {
		this.here.set(this.me.place).y += this.me.alt
		this.shoulder.set(this.here).y += 1.45
		this.was = this.me.dead
			? Option.none()
			: this.find({...from, wide: false, x: Math.sin(from.yaw), z: Math.cos(from.yaw)})
		return this.was
	}

	private find(from: View) {
		if (this.tops.empty) this.ready(26, 1e9)
		const edges = this.tops.round(this.here.x, this.here.z)
		this.hook.roofs.work = this.tops.moved || this.ready(48, 1) ? 65 : 130
		const result = Array.reduce(SLOTS, {best: Option.none<Aimed>(), least: 1.05}, (choice, slot) =>
			this.prey(from, choice, slot)
		)
		if (result.least <= 0) {
			this.others = []
			return result.best
		}
		const picks = this.ranked(edges, from, result.least)
		const choice = this.best(picks, from, this.ahead)
		if (Predicate.isNotUndefined(choice) && this.me.alt <= 0) this.secondary(choice, picks, from)
		else this.others = []
		const chosen = choice ?? this.allAround(edges, from)
		if (Predicate.isUndefined(chosen)) return result.best
		const hold = edgeOf(chosen.edge.solid, chosen.edge.side, chosen.place.to)
		return this.me.act.name === 'fling' && hold.at.distance(this.here) < 5
			? Option.none<Aimed>()
			: Option.some<Aimed>({
					below: chosen.at.y < chosen.edge.height,
					hold,
					sign: chosen.at,
					solid: Option.some(chosen.edge.solid)
				})
	}

	still(hold: Hold) {
		return this.hook.still(hold)
	}

	private allAround(edges: readonly Lip[], from: View) {
		if (this.me.alt > 0 || this.land.street(this.here.x, this.here.z, this.here.y)) return undefined
		this.hook.roofs.work = 260
		const wide = {...from, wide: true}
		return this.best(this.ranked(edges, wide, 9), wide, this.around)
	}

	private ranked(edges: readonly Lip[], from: View, least: number) {
		return pipe(
			edges,
			Array.flatMap(edge => this.placesOn(edge, from, least)),
			Array.sortWith(pick => pick.away, Number.Order)
		)
	}

	private best(picks: readonly Pick[], from: View, search: Search) {
		const mine = Option.getOrUndefined(Array.findFirst(picks, pick => pick.kept))
		const kept = Predicate.isNotUndefined(mine) && this.goes(mine, from, search) ? mine : undefined
		for (const pick of picks) {
			if (this.hook.roofs.work <= 0 || pick.away >= (kept?.away ?? 9)) break
			if (pick !== mine && this.goes(pick.kept ? {...pick, kept: false} : pick, from, search)) return pick
		}
		return kept
	}

	// These scratches never participate in a throw. Check one every fourth
	// picture, with a separate budget and without displacing the main route.
	private secondary(chosen: Pick, picks: readonly Pick[], from: View) {
		function far(a: Pick, b: Pick) {
			return Math.hypot(a.at.x - b.at.x, a.at.z - b.at.z) > 5
		}
		this.others = Array.filter(this.others, one => from.now - one.since <= 900 && far(one.pick, chosen))
		this.turns += 1
		if (this.turns % 4 !== 0) return
		const oldest = Array.isReadonlyArrayNonEmpty(this.others)
			? Array.min(
					this.others,
					Order.mapInput(Number.Order, (one: Scratch) => one.since)
				)
			: undefined
		const refresh = Predicate.isNotUndefined(oldest) && from.now - oldest.since > 350
		if (!refresh && this.others.length >= 2) return
		const pick = refresh
			? oldest.pick
			: Option.getOrUndefined(
					Array.findFirst(
						picks,
						one =>
							one.place.ready &&
							one.place.until <= from.now &&
							far(one, chosen) &&
							Array.every(this.others, t => far(t.pick, one))
					)
				)
		if (Predicate.isUndefined(pick)) return
		this.hook.roofs.work = 65
		if (!this.goes({...pick, kept: false}, from, this.spare)) return
		if (refresh) oldest.since = from.now
		else this.others = [...this.others, {pick, since: from.now}]
	}

	private prey(from: View, choice: Choice, slot: number) {
		const foe = Option.getOrUndefined(this.foe(slot))
		if (Predicate.isUndefined(foe) || foe.dead || foe.ink >= 0.3 || foe.alt > 0) return choice

		const held = from.lock === slot
		const away = held ? -1 : turn(from, foe.rig.chest.at)
		if (
			away >= 0.3 ||
			away * 0.6 >= choice.least ||
			!from.shows(foe.rig.chest.at) ||
			!this.hook.catches(foe) ||
			this.tops.met(this.shoulder, foe.rig.chest.at, 0.02)
		) {
			return choice
		}
		if (!this.chase.ok && Option.exists(this.chase.foe, one => one === foe) && from.now - this.chase.at < 150) {
			return choice
		}
		const close = Option.getOrUndefined(this.tops.within(this.here, foe.place, 2))
		if (Predicate.isUndefined(close)) return choice
		this.hook.roofs.close = close
		const hold = this.hook.prey(slot, {skip: false})
		this.chase.foe = Option.some(foe)
		this.chase.at = from.now
		this.chase.ok = Option.isSome(hold)
		const target = Option.getOrUndefined(hold)
		if (Predicate.isUndefined(target)) return choice
		return {
			best: Option.some<Aimed>({below: false, hold: target, sign: target.at, solid: Option.none()}),
			least: held ? -1 : away * 0.6
		}
	}

	private placesOn(edge: Lip, from: View, least: number) {
		const x = this.here.x - edge.at.x
		const z = this.here.z - edge.at.z
		const up = edge.at.y - this.here.y
		if (x * edge.out.x + z * edge.out.z < 0.1 || up < (from.wide ? -14 : -7) || up > REACH) return []
		if (
			up < 1.3 &&
			up > -0.5 &&
			Math.hypot(
				larger(larger(edge.solid.x0 - this.here.x, this.here.x - edge.solid.x1), 0),
				larger(larger(edge.solid.z0 - this.here.z, this.here.z - edge.solid.z1), 0)
			) < 2.4
		) {
			return []
		}
		if (from.wide) {
			return Array.filterMap(edge.places, (place, q) => {
				if (q % 3 !== 0 || place.bad || place.far > from.now) return Result.failVoid
				return this.rank(edge, place, new Vec().set(place.at), from, least)
			})
		}
		return this.inFront(edge, from, least, x, z)
	}

	private inFront(edge: Lip, from: View, least: number, x: number, z: number) {
		const ex = from.eye.x - edge.at.x
		const ez = from.eye.z - edge.at.z
		const across = from.x * edge.out.x + from.z * edge.out.z
		const far = -(ex * edge.out.x + ez * edge.out.z) / (Math.abs(across) < 1e-4 ? 1e-4 : across)
		const mid =
			far > 0
				? ex * edge.line.x + ez * edge.line.z + (from.x * edge.line.x + from.z * edge.line.z) * far
				: x * edge.line.x + z * edge.line.z
		const near = clamp(mid, -edge.end, edge.end)
		const a = edge.line.x * near - ex
		const c = edge.line.z * near - ez
		const on = a * from.x + c * from.z
		if (on <= 0 || Math.abs(a * from.z - c * from.x) > on * 1.75) return []
		const last = MutableRef.make(-1)
		return Array.filterMap(BESIDE, by => {
			const v = clamp(mid + by, -edge.end, edge.end)
			const q = smaller(Number.decrement(edge.places.length), Math.floor((v + edge.end) / edge.step + 0.5))
			if (q === last.current || (by !== 0 && Math.abs(v) === edge.end && Math.abs(near) === edge.end)) {
				return Result.failVoid
			}
			last.current = q
			const place = edge.places[q]
			if (Predicate.isUndefined(place) || place.bad || place.until > from.now) return Result.failVoid
			return this.rank(edge, place, new Vec().sum(edge.at, edge.line, v), from, least)
		})
	}

	private rank(edge: Lip, place: Place, at: Vec, from: View, least: number) {
		const distance = this.shoulder.distance(at)
		const behind = (at.x - this.here.x) * from.x + (at.z - this.here.z) * from.z < 0.5
		if ((from.wide ? distance < 3 : behind) || distance > REACH + 0.1) {
			return Result.failVoid
		}
		const kept = Option.exists(
			this.was,
			was =>
				was.hold.side === edge.side &&
				Option.exists(was.solid, one => one === edge.solid) &&
				Math.hypot(was.sign.x - at.x, was.sign.z - at.z) < 1.5
		)
		const bias = from.wide ? 0.4 : 0.09
		const away = turn(from, at) + distance * 0.008 - (kept ? bias : 0)
		return away < least ? Result.succeed<Pick>({at, away, edge, kept, place}) : Result.failVoid
	}

	private goes(pick: Pick, from: View, search: Search) {
		const roofs = this.hook.roofs
		if (!pick.place.checked) {
			roofs.work -= 1.5
			pick.place.measure(this.land, pick.edge)
		}
		pick.at.put(pick.at.x, pick.edge.height, pick.at.z)
		if (pick.place.bad || (!from.wide && !from.shows(pick.at) && !this.under(pick, from))) return false
		roofs.work -= 3
		const tip = new Vec().sum(pick.place.at, pick.edge.out, 0.08)
		tip.y += 0.06
		const over = this.tops.met(this.shoulder, tip, 0.02)
		if (!Number.between(this.shoulder.distance(tip), {maximum: REACH, minimum: 3}) || (over && !from.wide)) {
			pick.place.defer(from.now, from)
			return false
		}
		if (!pick.place.ready) {
			roofs.work -= 20
			this.tops.judge(pick.edge, pick.place)
			if (!pick.place.accepted()) return false
		}

		return this.flight(pick, from, search, {over})
	}

	// A cached way only sets the order of the trials once he moves. A route
	// that worked a fraction of a second ago can be blocked from here.
	private flight(pick: Pick, from: View, search: Search, state: {readonly over: boolean}) {
		const free = search.free
		const recent = Option.contains(free.edge, pick.edge) && from.now - free.at < 150
		if (recent && Option.contains(free.place, pick.place) && this.here.distance(free.from) < 0.01) return true
		const close = Option.getOrUndefined(this.tops.within(this.here, pick.place.to, 2))
		if (Predicate.isNotUndefined(close)) {
			const roofs = this.hook.roofs
			roofs.close = close
			const hold = {at: pick.place.at, out: pick.edge.out, side: pick.edge.side, to: pick.place.to, who: -1}
			const attempt = (nth: number) => {
				const way = roofs.way(nth, this.here, hold)
				if (way !== 1) return way
				if (state.over && !roofs.clears(hold)) return 0
				free.edge = Option.some(pick.edge)
				free.place = Option.some(pick.place)
				free.from.set(this.here)
				free.at = from.now
				free.nth = nth
				return 1
			}
			if (recent && attempt(free.nth) === 1) return true
			return this.trials(pick, from, search, attempt)
		}
		search.reset()
		pick.place.defer(from.now, from)
		return false
	}

	private trials(pick: Pick, from: View, search: Search, attempt: (n: number) => number) {
		if (this.hook.roofs.work <= 0 && !pick.kept) return false
		search.begin(pick.place, this.here)
		do {
			const result = attempt(search.nth)
			if (result < 0) {
				search.reset()
				pick.place.defer(from.now, from)
				return false
			}
			if (result === 1) {
				search.again()
				return true
			}
			search.next()
		} while (this.hook.roofs.work > (pick.kept ? -130 : 0))
		return false
	}

	private under(pick: Pick, from: View) {
		const spot = new Vec().sum(pick.at, pick.edge.out, 0.05)
		const distance = Math.hypot(spot.x - from.eye.x, spot.z - from.eye.z)
		const foot = larger(pick.place.foot + 1.2, from.eye.y - 9)
		const high = MutableRef.make(pick.edge.at.y)
		spot.y = larger(foot, from.eye.y + distance * Math.tan(from.pitch))
		if (spot.y >= high.current) return false
		const tries = MutableRef.make(0)
		while (!from.shows(spot)) {
			if (tries.current > 3 || spot.y - foot < 0.1) return false
			high.current = spot.y
			spot.y = tries.current > 2 ? foot : (spot.y + foot) / 2
			MutableRef.increment(tries)
		}
		const low = MutableRef.make(spot.y)
		forRange(0, 8, () => {
			spot.y = (low.current + high.current) / 2
			if (from.shows(spot)) low.current = spot.y
			else high.current = spot.y
		})
		spot.y = low.current - distance * 0.07
		if (spot.y < foot || !from.shows(spot) || this.tops.met(from.eye, new Vec().sum(spot, pick.edge.out, 0.4), 0)) {
			return false
		}
		pick.at.put(pick.at.x, spot.y, pick.at.z)
		return true
	}
}
