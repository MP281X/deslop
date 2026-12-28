// What happened in the fight, for the network and for whoever draws or sounds it.
import {Array, Number, Predicate} from 'effect'

import {exactCos, exactSin} from './exact.ts'
import type {Tape} from './tape.ts'
import {Vec} from './vector.ts'

const KEPT = 512
// Milliseconds of one step.
const MS = 1000 / 120

export class SimEvent {
	readonly along = new Vec()
	readonly at = new Vec()
	end = 0
	seed = 0
	yaw = 0
	harm = 0
	// The move it came from.
	m = ''
	ms = 0
	n = ''
	// The part of the body it met, -1 for none.
	part = -1
	power = 1
	rate = 1
	source = -1
	start = 0
	// When it was, in milliseconds: a blow lands between two steps.
	t = 0
	target = -1
	thing = ''
	tick = 0
	readonly to = new Vec()
	// Whose body tells it.
	who = -1

	between(pair: {readonly source: number; readonly target: number}) {
		this.source = pair.source
		this.target = pair.target
	}
}

export type EventRing = {head: number; readonly list: SimEvent[]}

export type Teller = {
	readonly act: {readonly name: string}
	readonly foe: {readonly slot: number}
	readonly rig: {readonly chest: {readonly at: Vec}}
	readonly slot: number
	readonly struckBy: number
	readonly yaw: number
}

export type SayOptions = {
	readonly along?: Vec
	readonly at?: Vec
	readonly move?: string
	readonly power?: number
	// How much of the step had gone by.
	readonly share?: number
}

export class Chronicle {
	readonly ring: EventRing = {head: 0, list: Array.makeBy(KEPT, () => new SimEvent())}
	clock = 0
	tick = 0
	private attacker = -1
	private victim = -1

	pass() {
		this.tick = Number.increment(this.tick)
	}

	// What was decided in a step is told of its beginning, what its movement brings of its end.
	run() {
		this.clock = this.tick * MS
	}

	// Until it is over, what is told is told of these two.
	between(attacker: number, victim: number) {
		this.attacker = attacker
		this.victim = victim
	}

	// Who did it, and to whom.
	private pairOf(name: string, teller: Teller) {
		if (name === 'critend') return {source: teller.struckBy, target: teller.slot}
		if (this.attacker < 0) return {source: teller.slot, target: teller.foe.slot}
		// A blow thrown back opens the one who struck.
		if ((name === 'crit' && teller.slot === this.victim) || (name === 'stagger' && teller.slot === this.attacker)) {
			return {source: this.victim, target: this.attacker}
		}
		return {source: this.attacker, target: this.victim}
	}

	say(name: string, teller: Teller, options: SayOptions = {}) {
		const event = new SimEvent()
		event.n = name
		event.m = options.move ?? teller.act.name
		event.who = teller.slot
		event.tick = this.tick
		event.t = this.clock - (1 - (options.share ?? 1)) * MS
		event.power = options.power ?? 1
		event.at.set(options.at ?? teller.rig.chest.at)
		if (Predicate.isNotUndefined(options.along)) event.along.set(options.along)
		else event.along.put(exactSin(teller.yaw), 0, exactCos(teller.yaw))
		event.between(this.pairOf(name, teller))
		this.ring.list[this.ring.head % KEPT] = event
		this.ring.head = Number.increment(this.ring.head)
		return event
	}

	keep(tape: Tape) {
		this.tick = tape.num(this.tick)
		this.clock = this.tick * MS
	}
}
