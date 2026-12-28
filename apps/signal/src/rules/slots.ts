// A few of those in the lobby, one bit for each.
import type {Tape} from './tape.ts'
import {FRIENDS} from './wire.ts'

export class Slots {
	private bits = 0

	get any() {
		return this.bits > 0
	}

	has(slot: number) {
		return Math.floor(this.bits / 2 ** (slot % FRIENDS)) % 2 === 1
	}

	add(slot: number) {
		if (!this.has(slot)) this.bits += 2 ** (slot % FRIENDS)
	}

	drop(slot: number) {
		if (this.has(slot)) this.bits -= 2 ** (slot % FRIENDS)
	}

	clear() {
		this.bits = 0
	}

	keep(tape: Tape) {
		this.bits = tape.num(this.bits)
	}
}
