// What the hook would take if the thumb came down now: an enemy, or the edge nearest to the middle of the picture of a top
// that sticks out over him or lies across a gap.
import {Array, Predicate, MutableRef, Number, Option, Result, pipe} from 'effect'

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

type View = Sighting & {readonly x: number; readonly z: number}
type Pick = {readonly at: Vec; readonly away: number; readonly edge: Lip; readonly kept: boolean; readonly place: Place}
type Choice = {readonly best: Option.Option<Aimed>; readonly least: number}

function turn(from: View, at: Vec) {
	const x = at.x - from.eye.x
	const z = at.z - from.eye.z
	return (
		Math.atan2(Math.abs(x * from.z - z * from.x), x * from.x + z * from.z) +
		Math.abs(Math.atan2(at.y - from.eye.y, Math.hypot(x, z)) - from.pitch - 0.16) * 0.3
	)
}

export class Aim {
	private readonly hook: Hook
	private readonly land: Land
	private readonly me: Fighter
	private readonly foe: (slot: number) => Option.Option<Fighter>
	private readonly tops: Tops
	private readonly here = new Vec()
	private readonly shoulder = new Vec()
	private readonly chase = {at: 0, foe: Option.none<Fighter>(), ok: false}
	private readonly free = {at: 0, edge: Option.none<Lip>(), from: new Vec(), place: Option.none<Place>(), v: 0}
	private readonly begun = {from: new Vec(), nth: 0, place: Option.none<Place>()}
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
		this.was = this.me.dead ? Option.none() : this.find({...from, x: Math.sin(from.yaw), z: Math.cos(from.yaw)})
		return this.was
	}

	private find(from: View) {
		if (this.tops.empty) this.ready(26, 1e9)
		const edges = this.tops.round(this.here.x, this.here.z)
		this.hook.roofs.work = this.tops.moved || this.ready(48, 1) ? 65 : 130
		const result = Array.reduce(SLOTS, {best: Option.none<Aimed>(), least: 1.05}, (choice, slot) =>
			this.prey(from, choice, slot)
		)
		if (result.least <= 0) return result.best
		const picks = pipe(
			edges,
			Array.flatMap(edge => this.placesOn(edge, from, result.least)),
			Array.sortWith(pick => pick.away, Number.Order)
		)
		const mine = Option.getOrUndefined(Array.findFirst(picks, pick => pick.kept))
		const kept = Predicate.isNotUndefined(mine) && this.goes(mine, from, {kept: true}) ? mine : undefined
		const chosen =
			Option.getOrUndefined(
				Array.findFirst(
					picks,
					pick =>
						pick !== mine &&
						pick.away < (kept?.away ?? 9) &&
						this.hook.roofs.work > 0 &&
						this.goes(pick, from, {kept: false})
				)
			) ?? kept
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
		const kept = Option.exists(this.chase.foe, one => one === foe) && from.now - this.chase.at < 150
		if (kept && !this.chase.ok) return choice
		const close = Option.getOrUndefined(this.tops.within(this.here, foe.place, 2))
		if (Predicate.isUndefined(close)) return choice
		this.hook.roofs.close = close
		const hold = this.hook.prey(slot, {skip: kept})
		if (!kept) {
			this.chase.foe = Option.some(foe)
			this.chase.at = from.now
			this.chase.ok = Option.isSome(hold)
		}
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
		if (x * edge.out.x + z * edge.out.z < 0.1 || up < -7 || up > REACH) return []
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
		if ((at.x - this.here.x) * from.x + (at.z - this.here.z) * from.z < 0.5 || distance > REACH + 0.1) {
			return Result.failVoid
		}
		const kept = Option.exists(
			this.was,
			was =>
				was.hold.side === edge.side &&
				Option.exists(was.solid, one => one === edge.solid) &&
				Math.hypot(was.sign.x - at.x, was.sign.z - at.z) < 1.5
		)
		const away = turn(from, at) + distance * 0.008 - (kept ? 0.09 : 0)
		return away < least ? Result.succeed<Pick>({at, away, edge, kept, place}) : Result.failVoid
	}

	private goes(pick: Pick, from: View, state: {readonly kept: boolean}) {
		const roofs = this.hook.roofs
		if (!pick.place.checked) {
			roofs.work -= 1.5
			pick.place.measure(this.land, pick.edge)
		}
		pick.at.put(pick.at.x, pick.edge.height, pick.at.z)
		if (pick.place.bad || (!from.shows(pick.at) && !this.under(pick, from))) return false
		roofs.work -= 3
		const tip = new Vec().sum(pick.place.at, pick.edge.out, 0.08)
		tip.y += 0.06
		if (
			!Number.between(this.shoulder.distance(tip), {maximum: REACH, minimum: 3}) ||
			this.tops.met(this.shoulder, tip, 0.02)
		) {
			pick.place.defer(from.now)
			return false
		}
		if (!pick.place.ready) {
			roofs.work -= 20
			this.tops.judge(pick.edge, pick.place)
			if (!pick.place.accepted()) return false
		}

		if (
			Option.exists(this.free.edge, one => one === pick.edge) &&
			from.now - this.free.at < (Option.exists(this.free.place, one => one === pick.place) ? 150 : 70) &&
			Math.abs(this.free.v - pick.place.along) < 0.8 &&
			this.here.distance(this.free.from) < 1.2
		) {
			return true
		}
		if (roofs.work <= 0 && !state.kept) return false
		return this.flight(pick, from.now, state)
	}

	// A particularly awkward edge can take more than one picture to resolve.
	private flight(pick: Pick, now: number, state: {readonly kept: boolean}) {
		const begun = this.begun
		if (!Option.exists(begun.place, one => one === pick.place) || this.here.distance(begun.from) >= 0.6) {
			begun.place = Option.some(pick.place)
			begun.from.set(this.here)
			begun.nth = 0
		}
		const close = Option.getOrUndefined(this.tops.within(this.here, pick.place.to, 2))
		if (Predicate.isNotUndefined(close)) {
			const roofs = this.hook.roofs
			roofs.close = close
			const hold = {at: pick.place.at, out: pick.edge.out, side: pick.edge.side, to: pick.place.to, who: -1}
			do {
				const result = roofs.way(begun.nth, this.here, hold)
				if (result < 0) break
				if (result > 0) {
					begun.nth = larger(0, Number.decrement(begun.nth))
					this.free.edge = Option.some(pick.edge)
					this.free.place = Option.some(pick.place)
					this.free.at = now
					this.free.from.set(this.here)
					this.free.v = pick.place.along
					return true
				}
				begun.nth += 1
			} while (roofs.work > 0)
			if (roofs.work <= 0) return state.kept
		}
		begun.place = Option.none()
		pick.place.defer(now)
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
