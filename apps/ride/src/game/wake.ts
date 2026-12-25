// The way a board came through the air, for a look that shows it.
import {Array, Number} from 'effect'

import type {Spot} from './rider.ts'

// The numbers of a place: x, y, s and when.
export const SIZE = 4
export const PLACES = 96
// Seconds it goes back.
export const LONG = 3
const EACH = Array.range(0, Number.decrement(PLACES))
// Further than this from one picture to the next is no ride but a jump.
const APART = 12

export class Wake {
	// The newest first. The first two are where the board is now, the others stay where they are.
	readonly places = new Float64Array(PLACES * SIZE)
	private isNew = true

	forget() {
		this.isNew = true
	}

	private put(place: number, spot: Spot, time: number) {
		const at = place * SIZE
		this.places[at] = spot.x
		this.places[Number.increment(at)] = spot.y + 0.25
		this.places[at + 2] = spot.s
		this.places[at + 3] = time
	}

	note(spot: Spot, time: number) {
		const [x = 0, y = 0, s = 0, last = 0] = this.places
		const stays = this.places[2 * SIZE + 3] ?? 0
		if (this.isNew || Math.hypot(spot.x - x, spot.y + 0.25 - y, spot.s - s) > APART) {
			for (const place of EACH) this.put(place, spot, time)
			this.isNew = false
			return
		}
		if (last - stays >= LONG / (PLACES - 4)) this.places.copyWithin(2 * SIZE, SIZE)
		this.put(0, spot, time)
		this.put(1, spot, time)
	}
}
