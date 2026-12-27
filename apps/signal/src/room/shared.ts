// One rewind window per fight. The stairs and tunnel between them are longer than any blow or dash.
import {Option} from 'effect'

import type {Settled} from './contract.ts'

import {PLACES} from '#places/list.ts'
import type {WorldId} from '#places/list.ts'
import {doorman} from '#rules/doorman.ts'
import {newFoe} from '#rules/foe.ts'
import type {Deed} from '#rules/foe.ts'
import {Timeline} from '#rules/timeline.ts'
import type {Trace} from '#rules/timeline.ts'

export function waiting(world: WorldId, dice: number, tick: number, blow = 0) {
	return {
		foe: {...newFoe(PLACES[world], dice), blow},
		gate: world === 'foundry' ? Option.some(doorman(dice, blow)) : Option.none(),
		tick
	} satisfies Settled
}

export class Battles {
	readonly court: Timeline
	readonly gate: Option.Option<Timeline>

	constructor(world: WorldId, settled: Settled, back: number) {
		const place = PLACES[world]
		this.court = new Timeline(place, settled.foe, settled.tick, back)
		this.gate = Option.map(settled.gate, foe => new Timeline(place, foe, settled.tick, back))
	}

	fightAt(z: number) {
		return z < -46 ? Option.getOrElse(this.gate, () => this.court) : this.court
	}

	get tick() {
		return this.court.tick
	}

	get settled() {
		return {...this.court.settled, gate: Option.map(this.gate, one => one.settled.foe)}
	}

	get filed() {
		return Option.match(this.gate, {
			onNone: () => this.court.filed,
			onSome: gate => [...this.court.filed, ...gate.filed]
		})
	}

	forget(id: number) {
		this.court.forget(id)
		for (const gate of Option.toArray(this.gate)) gate.forget(id)
	}

	trace(trace: Trace) {
		this.fightAt(trace.z).trace(trace)
	}

	hear(deed: Deed) {
		this.fightAt(deed.z).hear(deed)
	}

	hearLate(deed: Deed) {
		return this.fightAt(deed.z).hearLate(deed)
	}

	settle(settled: Settled) {
		this.court.settle(settled.tick, settled.foe)
		Option.map(Option.all([this.gate, settled.gate]), pair => {
			pair[0].settle(settled.tick, pair[1])
		})
	}

	advance(tick: number) {
		this.court.advance(tick)
		for (const gate of Option.toArray(this.gate)) gate.advance(tick)
	}
}
