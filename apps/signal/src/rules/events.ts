// What happened in the fight, for the network and for whoever draws or sounds it.
import {Array, Number, Predicate, Schema, Struct} from 'effect'

import {exactCos, exactSin} from './exact.ts'
import type {Material} from './structures.ts'
import type {Tape} from './tape.ts'
import {Vec} from './vector.ts'
import {MS} from './wire.ts'

// Everything there is to tell of a fight, and what is told of it beside who, whom, when and where: where and which way it
// met, also on what, also how long until the blow, or only that it was. One more is a row here.
const Told = Schema.Literals(['contact', 'trace', 'wall', 'warning'])
export const EVENTS = {
	beckon: 'contact',
	bite: 'contact',
	block: 'contact',
	broken: 'contact',
	charge: 'contact',
	crack: 'contact',
	crit: 'contact',
	critend: 'contact',
	cut: 'contact',
	dash: 'contact',
	dashend: 'contact',
	die: 'contact',
	dodge: 'trace',
	fallcut: 'contact',
	flop: 'contact',
	grasp: 'contact',
	heavy: 'contact',
	hit: 'contact',
	hook: 'contact',
	horn: 'contact',
	jump: 'contact',
	land: 'contact',
	letgo: 'contact',
	limp: 'contact',
	parry: 'contact',
	plan: 'trace',
	raise: 'trace',
	red: 'warning',
	scrape: 'wall',
	shatter: 'wall',
	sheet: 'contact',
	slam: 'contact',
	stagger: 'contact',
	step: 'contact',
	through: 'contact',
	turn: 'trace',
	unplan: 'trace',
	wall: 'wall',
	white: 'warning'
} as const satisfies Record<string, typeof Told.Type>
export type EventName = typeof EventName.Type
export const EventName = Schema.Literals(Struct.keys(EVENTS))

export class SimEvent {
	readonly along = new Vec()
	readonly at = new Vec()
	full = false
	harm = 0
	// Of what a blade met.
	material: typeof Material.Type = 'stone'
	// The move it came from.
	m = ''
	ms = 0
	readonly n: EventName
	power = 1
	rate = 1
	source = -1
	target = -1
	tick = 0

	constructor(n: EventName) {
		this.n = n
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

export type TellOptions = {readonly along?: Vec; readonly at?: Vec; readonly move?: string; readonly power?: number}

export class Chronicle {
	readonly ring: EventRing = {head: 0, list: Array.empty<SimEvent>()}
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
	private pairOf(name: EventName, teller: Teller) {
		if (name === 'critend') return {source: teller.struckBy, target: teller.slot}
		if (this.attacker < 0) return {source: teller.slot, target: teller.foe.slot}
		// A blow thrown back opens the one who struck.
		if ((name === 'crit' && teller.slot === this.victim) || (name === 'stagger' && teller.slot === this.attacker)) {
			return {source: this.victim, target: this.attacker}
		}
		return {source: this.attacker, target: this.victim}
	}

	say(name: EventName, teller: Teller, options: TellOptions = {}) {
		const event = new SimEvent(name)
		event.m = options.move ?? teller.act.name
		event.tick = this.tick
		event.power = options.power ?? 1
		event.at.set(options.at ?? teller.rig.chest.at)
		if (Predicate.isNotUndefined(options.along)) event.along.set(options.along)
		else event.along.put(exactSin(teller.yaw), 0, exactCos(teller.yaw))
		const pair = this.pairOf(name, teller)
		event.source = pair.source
		event.target = pair.target
		// Far more than one step tells.
		this.ring.list[this.ring.head % 512] = event
		this.ring.head = Number.increment(this.ring.head)
		return event
	}

	keep(tape: Tape) {
		tape.keep(this, 'tick')
		this.clock = this.tick * MS
	}
}
