// The picture inside Torn paper: how far it is torn open, and how far the wind draws the sheet out. Only for the look.
import {Number} from 'effect'

import type {Act} from './act.ts'
import {clamp, larger, smooth} from './math.ts'
import type {Tape} from './tape.ts'

export class Tear {
	// Torn open from the moment the blow can no longer be stopped until it is spent.
	rip = 0
	spread = 1

	pass(act: Act, dt: number) {
		const [opens, open, closes, closed] = act.def.rips
		const rip = smooth(act.t, opens, open) * (1 - smooth(act.t, closes, closed))
		this.rip = larger(rip, this.rip - dt * 7)
		const [from, wide, narrows, till] = act.def.spreads.when
		const spread =
			1 + Number.decrement(act.def.spreads.by) * smooth(act.t, from, wide) * (1 - smooth(act.t, narrows, till))
		this.spread += clamp(spread - this.spread, -dt * 4, dt * 4)
	}

	keep(tape: Tape) {
		this.rip = tape.num(this.rip)
		this.spread = tape.num(this.spread)
	}
}
