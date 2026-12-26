// The last moments of a fight, kept so that what somebody did a little earlier still counts as they saw it: the enemy goes back to that step and is worked out again.
// The server and the phones run this same class, and the server's word about an old step settles what they differ in.
import {Array, Function, HashMap, Number, Option, Order, Predicate, Tuple, pipe} from 'effect'

import {Deed, answerFoe, cutFoe, stepFoe} from './foe.ts'
import type {Foe, Rival} from './foe.ts'
import {clamp, lerp} from './math.ts'
import type {Place} from './place.ts'

// Whoever was silent for a second is no longer fought.
const SILENT = 120
// Metres in a step, and none of our dashes is so fast.
const FASTEST = 0.4
// What makes two states of the enemy the same moment.
const SAME = [
	'action',
	'second',
	'sequence',
	'alone',
	'age',
	'attack',
	'blow',
	'dice',
	'isDodged',
	'lasts',
	'side',
	'stop',
	'target',
	'wait'
] as const satisfies readonly (keyof Foe)[]
const BY_TICK = Order.mapInput(Order.Number, (deed: Deed) => deed.tick)

// Where one of us was at a step, and how the enemy sees them.
export type Trace = Rival & {readonly tick: number}

export type Outcome = {readonly damage: number; readonly result: ReturnType<typeof cutFoe>['result']}

export function keyOf(deed: Deed) {
	return `${deed.by} ${deed.n}`
}

export class Timeline {
	private deeds: readonly Deed[] = []
	// The first step that has to be worked out again.
	private dirty: number
	private first: number
	private readonly back: number
	private outcomes = HashMap.empty<string, Outcome>()
	private readonly place: Place
	private states: Array.NonEmptyReadonlyArray<Foe>
	private traces = HashMap.empty<number, readonly Trace[]>()

	// `back` is how many steps can still change.
	constructor(place: Place, foe: Foe, tick: number, back: number) {
		this.place = place
		this.back = back
		this.states = [foe]
		this.first = tick
		this.dirty = Number.increment(tick)
	}

	get tick() {
		return Number.decrement(this.first + this.states.length)
	}

	get foe() {
		return Array.lastNonEmpty(this.states)
	}

	// The oldest step that can still change, and the enemy then.
	get settled() {
		return {foe: Array.headNonEmpty(this.states), tick: this.first}
	}

	// The deeds that still count for a step that can change.
	get filed() {
		return Array.filter(this.deeds, deed => deed.tick > this.first)
	}

	private foeAt(tick: number) {
		return this.states[clamp(tick, this.first, this.tick) - this.first] ?? this.foe
	}

	// Between two traces somebody moved evenly; after the last one they went on for a moment.
	private rivals(tick: number) {
		return pipe(
			HashMap.toValues(this.traces),
			Array.map(traces => {
				const index = pipe(
					traces,
					Array.findLastIndex(trace => trace.tick <= tick),
					Option.getOrElse(Function.constant(-1))
				)
				const next = Array.get(traces, Number.increment(index))
				return pipe(
					traces,
					Array.get(index),
					Option.filter(last => tick - last.tick < SILENT),
					Option.map(last => {
						const before = pipe(
							traces,
							Array.get(Number.decrement(index)),
							Option.getOrElse(() => last)
						)
						const from = Option.isSome(next) ? last : before
						const to = Option.getOrElse(next, () => last)
						const span = Number.max(1, to.tick - from.tick)
						// Nobody runs that fast: they were set down somewhere else.
						if (Math.hypot(to.x - from.x, to.z - from.z) > span * FASTEST) return last
						const share = clamp((tick - from.tick) / span, 0, 1 + 12 / span)
						return {...last, x: lerp(from.x, to.x, share), z: lerp(from.z, to.z, share)} satisfies Rival
					})
				)
			}),
			Array.getSomes
		)
	}

	// How many of us stand against it at a step.
	crowd(tick: number) {
		return Array.countBy(this.rivals(tick), rival => rival.isEngaged && rival.isStanding)
	}

	trace(trace: Trace) {
		const known = pipe(this.traces, HashMap.get(trace.id), Option.getOrElse(Array.empty<Trace>))
		if (Array.some(known, one => one.tick >= trace.tick)) return
		const since = Option.match(Array.last(known), {onNone: () => trace.tick, onSome: last => last.tick})
		this.traces = HashMap.set(this.traces, trace.id, [...known, trace])
		this.dirty = Number.min(this.dirty, Number.max(Number.increment(since), Number.increment(this.first)))
	}

	forget(id: number) {
		this.traces = HashMap.remove(this.traces, id)
	}

	// Files a deed under the step it was done at, and tells which one that became.
	hear(deed: Deed) {
		const key = keyOf(deed)
		const filed = {
			...deed,
			tick: Number.clamp(deed.tick, {maximum: this.tick, minimum: Number.increment(this.first)})
		} satisfies Deed
		const before = Array.findFirst(this.deeds, one => keyOf(one) === key)
		this.deeds = pipe(
			this.deeds,
			Array.filter(one => keyOf(one) !== key),
			Array.append(filed),
			Array.sort(BY_TICK)
		)
		const since = Option.match(before, {onNone: () => filed.tick, onSome: one => Number.min(one.tick, filed.tick)})
		this.dirty = Number.clamp(since, {maximum: this.dirty, minimum: Number.increment(this.first)})
		return filed
	}

	// A cut that arrives late does not take back a blow the others already see coming: it counts from now on.
	hearLate(deed: Deed) {
		const isOvertaken =
			Predicate.isTagged(deed, 'Cut') && this.crowd(this.tick) > 1 && this.foe.blow > this.foeAt(deed.tick).blow
		return this.hear(isOvertaken ? {...deed, tick: this.tick} : deed)
	}

	outcome(deed: Deed) {
		return HashMap.get(this.outcomes, keyOf(deed))
	}

	// The server's word about a step.
	settle(tick: number, foe: Foe) {
		const own = this.foeAt(tick)
		if (
			Number.between(tick, {maximum: this.tick, minimum: this.first}) &&
			Math.hypot(own.x - foe.x, own.z - foe.z) < 0.03 &&
			Math.abs(own.hp - foe.hp) < 0.01 &&
			Array.every(SAME, key => own[key] === foe[key]) &&
			(foe.kind === 'reaper' || (own.yaw === foe.yaw && Array.every(foe.floor, (age, i) => own.floor[i] === age)))
		) {
			return
		}
		this.states = [foe, ...(tick < this.first ? [] : Array.drop(this.states, Number.increment(tick - this.first)))]
		this.first = tick
		this.dirty = Number.increment(tick)
	}

	private step(foe: Foe, tick: number) {
		const rivals = this.rivals(tick)
		const crowd = Number.max(1, this.crowd(tick))
		return pipe(
			this.deeds,
			Array.filter(deed => deed.tick === tick),
			Array.reduce(stepFoe(foe, rivals, this.place), (one, deed) =>
				Deed.match(deed, {
					Answered: answer => answerFoe(one, answer, crowd),
					Cut: cut => {
						const done = cutFoe(one, cut, crowd)
						this.outcomes = HashMap.set(this.outcomes, keyOf(cut), {damage: done.damage, result: done.result})
						return done.foe
					}
				})
			)
		)
	}

	// Works out every step that is new or has changed, up to this one.
	advance(tick: number) {
		const from = Number.min(this.dirty, Number.increment(this.tick))
		if (from > tick) return
		const kept = Array.take(this.states, from - this.first)
		const known = Array.appendAll(
			kept,
			Array.unfold({foe: Option.getOrElse(Array.last(kept), () => this.foe), tick: from}, before => {
				if (before.tick > tick) return Option.none()
				const foe = this.step(before.foe, before.tick)
				return Option.some(Tuple.make(foe, {foe, tick: Number.increment(before.tick)}))
			})
		)
		const old = Number.max(0, known.length - this.back)
		const states = Array.drop(known, old)
		if (Array.isArrayNonEmpty(states)) this.states = states
		this.first += old
		this.dirty = Number.increment(tick)
		if (old > 0) this.trim()
	}

	private trim() {
		const oldest = this.first - this.back
		this.deeds = Array.filter(this.deeds, deed => deed.tick >= oldest)
		this.outcomes = HashMap.filter(this.outcomes, (_outcome, key) =>
			Array.some(this.deeds, deed => keyOf(deed) === key)
		)
		this.traces = HashMap.map(this.traces, traces => {
			const recent = Array.filter(traces, trace => trace.tick >= oldest)
			return Array.isReadonlyArrayNonEmpty(recent) ? recent : Array.takeRight(traces, 1)
		})
	}
}
