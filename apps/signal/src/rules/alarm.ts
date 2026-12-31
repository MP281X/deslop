// A lookout who has blown his horn: those who walk the roads around run to where he stood.
import {Array, Option, pipe} from 'effect'

import {exactHypot} from './exact.ts'
import type {Flat} from './math.ts'
import type {Tape} from './tape.ts'
import {HZ} from './wire.ts'

// Seconds until those who came give up and go back to their road.
const LASTS = 40
const MOST = 4
// Metres at which a patrol hears it.
export const HEARD = 100
// How many numbers they take in a kept game.
export const ALARMED = MOST * 3

// The last few. A fifth takes the place of the oldest.
export class Alarms {
	private readonly rows = Array.makeBy(MOST, () => ({until: 0, x: 0, z: 0}))

	sound(at: Flat, tick: number) {
		const row = Array.reduce(this.rows, this.rows[0], (a, b) => (b.until < a.until ? b : a))
		row.until = tick + LASTS * HZ
		row.x = at.x
		row.z = at.z
	}

	ringing(tick: number) {
		return Array.filter(this.rows, row => tick < row.until)
	}

	// The one nearest to a place, for whoever hears it there.
	near(at: Flat, tick: number) {
		return pipe(
			this.ringing(tick),
			Array.map(row => ({far: exactHypot(row.x - at.x, row.z - at.z), row})),
			Array.filter(one => one.far < HEARD),
			Array.reduce(Option.none<{readonly far: number; readonly row: Flat}>(), (best, one) =>
				Option.exists(best, other => other.far <= one.far) ? best : Option.some(one)
			),
			Option.map(one => one.row)
		)
	}

	keep(tape: Tape) {
		for (const row of this.rows) tape.keep(row, 'until', 'x', 'z')
	}
}
