// Keep the nearest visible throw until a different one wins by a clear
// angle. Spend the spare work of a picture looking for a way round a wall.
import {Array, Function, MutableRef, Number, Option, Predicate, pipe} from 'effect'

import {Alternatives, Gaze, key, landing} from './target.ts'
import type {Pick, Sighting} from './target.ts'
import {Tops} from './tops.ts'
import type {Lip} from './tops.ts'

import type {Fighter} from '#rules/fighter.ts'
import {Hook} from '#rules/hook.ts'
import type {Land} from '#rules/land.ts'
import {smaller} from '#rules/math.ts'
import {REACH} from '#rules/roofs.ts'
import type {Hold} from '#rules/roofs.ts'
import {Vec} from '#rules/vector.ts'
import {ACTORS, FRIENDS} from '#rules/wire.ts'

const WORK = 220
const KEEP = 0.035
const SLOTS = Array.range(FRIENDS, Number.decrement(ACTORS))
const BESIDE = Array.flatMap(Array.range(1, 5), n => [-0.4 * n, 0.4 * n])
export type Aimed = {readonly hold: Hold; readonly pick: Option.Option<Pick>; readonly sign: Vec}
type Choice = {readonly best: Option.Option<Aimed>; readonly least: number}
type Route = {readonly edge: Lip; readonly index: number}

export class Aim {
	private readonly hook: Hook
	private readonly land: Land
	private readonly me: Fighter
	private readonly foe: (slot: number) => Option.Option<Fighter>
	private readonly tops: Tops
	private readonly here = new Vec()
	private readonly shoulder = new Vec()
	private readonly sight = new Vec()
	private readonly gaze = new Gaze()
	private readonly other = new WeakMap<Lip, Alternatives>()
	private readonly chase = {at: 0, foe: Option.none<Fighter>(), ok: false}
	private free = Option.none<Route & {readonly at: number}>()
	private begun = Option.none<Route & {readonly id: number; readonly moved: number}>()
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
		this.was = this.me.dead || this.me.act.def.lying ? Option.none() : this.find(from)
		return this.was
	}
	// A press belongs to the pictured mark, even if the view has turned
	// before the finger lifts. A shove can put the same edge just out of reach.
	pressed(mark: Aimed, ms: number) {
		if (!this.hook.available) return Option.none<Hold>()
		if (this.hook.still(mark.hold)) return Option.some(mark.hold)
		if (ms <= 200) return Option.none<Hold>()
		return Option.flatMap(mark.pick, pick =>
			Array.findFirst(BESIDE, by => {
				const along = pick.along + by
				if (Math.abs(along) > pick.edge.end) return Option.none<Hold>()
				const hold = landing({along, depth: pick.depth, edge: pick.edge}, this.land)
				return this.hook.still(hold) ? Option.some(hold) : Option.none<Hold>()
			})
		)
	}
	private find(from: Sighting) {
		if (this.tops.empty) this.ready(26, 1e9)
		const edges = this.tops.round(this.here.x, this.here.z)
		this.hook.roofs.work = this.tops.moved || this.ready(48, 1) ? WORK / 2 : WORK
		this.gaze.start(from, this.here)
		const picks = Array.flatMap(edges, edge => Option.toArray(this.gaze.nearest(edge, from.eye, this.here)))
		const top = this.choose(picks, from)
		return Option.filter(
			Array.reduce(
				SLOTS,
				{
					best: Option.map(top, pick => ({hold: landing(pick, this.land), pick: Option.some(pick), sign: pick.sign})),
					least: Option.getOrUndefined(top)?.score ?? 9
				},
				(choice, slot) => this.prey(from, choice, slot)
			).best,
			mark => mark.hold.who >= 0 || this.me.act.name !== 'fling' || mark.hold.at.distance(this.here) >= 5
		)
	}
	private alternatives(edge: Lip) {
		const list = this.other.get(edge) ?? new Alternatives()
		this.other.set(edge, list)
		return list
	}
	private keep(picks: readonly Pick[], from: Sighting) {
		return pipe(
			this.was,
			Option.flatMap(mark => mark.pick),
			Option.flatMap(old => {
				const near = Option.getOrUndefined(Array.findFirst(picks, pick => pick.edge === old.edge))
				if (Predicate.isUndefined(near)) return Option.none<Pick>()
				if (this.goes(near, from, {kept: true})) return Option.some(near)
				const same = this.gaze.spot(old.edge, from.eye, this.here, old)
				return this.goes(same, from, {kept: true}) ? Option.some(same) : Option.none<Pick>()
			})
		)
	}
	private choose(candidates: Pick[], from: Sighting) {
		const kept = this.keep(candidates, from)
		if (Option.isNone(kept)) this.hook.roofs.work += 250
		const limit = Option.match(kept, {onNone: Function.constant(9), onSome: pick => pick.score - KEEP})
		const picks: Pick[] = candidates
		while (this.hook.roofs.work > 0) {
			const index = MutableRef.make(-1)
			const score = MutableRef.make(limit)
			Array.forEach(picks, (pick, i) => {
				if (pick.score < score.current) {
					score.current = pick.score
					index.current = i
				}
			})
			const pick = picks[index.current]
			if (Predicate.isUndefined(pick)) break
			if (this.goes(pick, from, {kept: false})) return Option.some(pick)
			const list = this.alternatives(pick.edge)
			this.hook.roofs.work -= list.prepare(pick.edge, from, this.here, this.gaze)
			const next = list.take(from, this.here, this.gaze)
			picks[index.current] = next ?? {...pick, score: 9}
		}
		return kept
	}
	private shows(at: Vec, from: Sighting, options: {readonly kept: boolean}) {
		if (!from.shows(at, options)) return false
		this.hook.roofs.work -= 2
		this.sight.set(at).y += 0.05
		return !this.tops.met(from.eye, this.sight, 0.02)
	}
	private goes(pick: Pick, from: Sighting, options: {readonly kept: boolean}) {
		const list = this.alternatives(pick.edge)
		if (!options.kept && list.skip(pick, from.now, this.gaze.moved)) return false
		const reject = (ms = 260) => list.reject(pick, from.now + ms, this.gaze.moved)
		const edge: Lip = pick.edge
		const place =
			edge.places[smaller(Number.decrement(edge.places.length), Math.floor((pick.along + edge.end) / edge.step + 0.5))]
		if (Predicate.isUndefined(place)) return reject()
		this.tops.judge(edge, place)
		if (place.bad) return reject(1e9)
		if (!this.shows(pick.sign, from, options)) return reject()
		this.hook.roofs.work -= 3
		const at = new Vec().sum(edge.at, edge.line, pick.along)
		this.sight.sum(at, edge.out, 0.08).y += 0.06
		if (!Number.between(this.shoulder.distance(this.sight), {maximum: REACH, minimum: 3})) return reject()
		const cut = this.tops.met(this.shoulder, this.sight, 0.02)
		if (cut && this.me.alt > 0) return reject()
		const hold = {...landing(pick, this.land), at}
		this.hook.roofs.work -= 15
		const near = Option.getOrUndefined(this.tops.within(hold.to, hold.to, 0.7))
		if (Predicate.isUndefined(near)) return reject(1)
		if (!this.hook.roofs.isGood(hold.to, near, Option.some(hold))) return reject(4000)
		const close = Option.getOrUndefined(this.tops.within(this.here, hold.to, 2))
		if (Predicate.isUndefined(close)) return reject(1)
		this.hook.roofs.close = close
		return this.route(pick, hold, from.now, {cut, kept: options.kept})
	}
	private route(pick: Pick, hold: Hold, now: number, options: {readonly cut: boolean; readonly kept: boolean}) {
		const test = (index: number) => {
			const way = this.hook.roofs.way(index, this.here, hold)
			if (way !== 1) return way
			if (options.cut && !this.hook.roofs.clears(hold)) return 0
			this.free = Option.some({at: now, edge: pick.edge, index})
			return 1
		}
		if (Option.exists(this.free, last => last.edge === pick.edge && now - last.at < 150 && test(last.index) === 1)) {
			return true
		}
		const id = key(pick)
		const prior = Option.getOrUndefined(this.begun)
		const moved = this.gaze.moved
		const i = MutableRef.make(prior?.edge === pick.edge && prior.id === id && prior.moved === moved ? prior.index : 0)
		this.begun = Option.none()
		while (this.hook.roofs.work >= -WORK || options.kept || i.current === 0) {
			const pass = test(i.current)
			if (pass === 1) return true
			if (pass < 0) return this.alternatives(pick.edge).reject(pick, now + 260, moved)
			MutableRef.increment(i)
		}
		this.begun = Option.some({edge: pick.edge, id, index: i.current, moved})
		return false
	}
	private prey(from: Sighting, choice: Choice, slot: number) {
		const foe = Option.getOrUndefined(this.foe(slot))
		if (Predicate.isUndefined(foe) || foe.ink >= 0.3 || !this.hook.catches(foe)) return choice
		const kept = Option.exists(this.was, old => old.hold.who === slot)
		const least = this.gaze.turn(foe.rig.chest.at, from.eye) + 0.06 - (kept ? KEEP : 0)
		if (
			least >= choice.least ||
			!this.shows(foe.rig.chest.at, from, {kept}) ||
			this.tops.met(this.shoulder, foe.rig.chest.at, 0.02)
		) {
			return choice
		}
		if (!this.chase.ok && Option.contains(this.chase.foe, foe) && from.now - this.chase.at < 150) return choice
		const close = Option.getOrUndefined(this.tops.within(this.here, foe.place, 2))
		if (Predicate.isUndefined(close)) return choice
		this.hook.roofs.close = close
		const hold = this.hook.prey(slot, {skip: false})
		this.chase.foe = Option.some(foe)
		this.chase.at = from.now
		this.chase.ok = Option.isSome(hold)
		const target = Option.getOrUndefined(hold)
		if (Predicate.isUndefined(target) || !this.shows(target.to, from, {kept})) return choice
		return {best: Option.some({hold: target, pick: Option.none(), sign: target.at}), least}
	}
}
