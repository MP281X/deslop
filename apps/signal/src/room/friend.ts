// Another of us on this machine: a moment behind, so their moves are whole and never guessed.
import {Array, Function, Number, Option, pipe} from 'effect'

import type {Mark} from './contract.ts'
import {bodyAt} from './mark.ts'
import type {Battles} from './shared.ts'

import {Happening} from '#rules/body.ts'
import type {Act, Body} from '#rules/body.ts'
import {happeningOf} from '#rules/deeds.ts'
import type {Deed} from '#rules/foe.ts'
import type {Ground} from '#rules/ground.ts'
import {clamp} from '#rules/math.ts'
import {EDGE, HEAVY, HZ, LIGHT} from '#rules/timings.ts'

// Steps between two marks, and a little for the one that comes late.
const LEAST = 7
// Whoever was not heard of for so long is not shown.
const GONE = 2.5 * HZ
// Seconds until the edge of a cut on the way arrives.
const CUT = 0.15

// A swing, a miss or a dodge shows in the body itself.
function begun(before: Body, body: Body, by: number) {
	const at = [body.x, body.y, body.z] as const
	const act: Act = body.act
	// The way and the fight count their swings apart.
	if (act.swing > before.act.swing && body.isFighting === before.isFighting) {
		const isHeavy = act.kind === 'heavy'
		const windup = act.isFast || act.isHeld ? HEAVY.fastWindup : HEAVY.windup
		const light = act.kind === 'cut' ? CUT : LIGHT.windup + EDGE.hero * LIGHT.active
		const arrives = (isHeavy ? windup + EDGE.hero * HEAVY.active : light) - act.since
		return Option.some(Happening.cases.Swung.make({arrives: Number.max(0, arrives), at, by, isHeavy}))
	}
	if (act.phase === 'whiff' && before.act.phase !== 'whiff') return Option.some(Happening.cases.Missed.make({at, by}))
	if (body.isFighting && act.kind === 'dodge' && before.act.kind !== 'dodge') {
		return Option.some(Happening.cases.Dodged.make({at, by, dx: act.x, dz: act.z}))
	}
	return Option.none<Happening>()
}

export class Friend {
	body: Body
	readonly id: number
	private deeds: readonly Deed[] = []
	private delay = LEAST
	private readonly ground: Ground
	private marks: Array.NonEmptyReadonlyArray<Mark>
	private shown: number
	private wanted = LEAST

	constructor(id: number, mark: Mark, ground: Ground) {
		this.id = id
		this.ground = ground
		this.marks = [mark]
		this.shown = mark.tick
		this.body = bodyAt(mark, mark, mark.tick, ground)
	}

	hear(mark: Mark, tick: number) {
		const last = Array.lastNonEmpty(this.marks)
		if (mark.tick <= last.tick) return
		this.marks = [...this.marks, mark]
		// As far behind as the latest of their last marks came.
		this.wanted = clamp(Number.max(this.wanted - 0.2, Number.increment(tick - last.tick)), LEAST, 72)
	}

	do(deed: Deed) {
		this.deeds = [...this.deeds, deed]
	}

	isGone(tick: number) {
		return tick - Array.lastNonEmpty(this.marks).tick > GONE
	}

	step(tick: number, timeline: Battles) {
		this.delay += clamp(this.wanted - this.delay, -0.02, 0.3)
		const before = this.shown
		this.shown = Number.max(before, tick - this.delay)
		const index = pipe(
			this.marks,
			Array.findLastIndex(mark => mark.tick <= this.shown),
			Option.getOrElse(Function.constant(0))
		)
		this.marks = pipe(this.marks, Array.drop(index), rest => (Array.isReadonlyArrayNonEmpty(rest) ? rest : this.marks))
		const from = Array.headNonEmpty(this.marks)
		const body = bodyAt(from, this.marks[1] ?? from, this.shown, this.ground)
		const isNew = from.tick > before && from.tick <= this.shown
		const old = this.body
		this.body = {...body, passage: Option.filter(from.passage, () => isNew)}
		return [...Option.toArray(begun(old, this.body, this.id)), ...this.done(timeline)]
	}

	private done(timeline: Battles) {
		const due = Array.filter(this.deeds, deed => deed.tick <= this.shown)
		this.deeds = Array.filter(this.deeds, deed => deed.tick > this.shown)
		return Array.getSomes(
			Array.map(due, deed =>
				happeningOf(deed, timeline.fightAt(deed.z).foe, timeline.fightAt(deed.z).outcome(deed), this.body.y)
			)
		)
	}
}
