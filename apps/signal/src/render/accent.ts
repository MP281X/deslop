// Hold the displayed contact, never the input, audio or simulation clock.
import {String} from 'effect'

import {NAMES} from '#rules/kinds.ts'
import {clamp} from '#rules/math.ts'

export type Contact = {readonly move: number; readonly n: string; readonly source: number; readonly target: number}

export function heavyContact(event: Contact) {
	return event.n === 'hit' && String.includes(NAMES[event.move] ?? '', 'heavy')
}

export class Accent {
	private readonly motion: Pick<MediaQueryList, 'matches'>
	constructor(motion: Pick<MediaQueryList, 'matches'>) {
		this.motion = motion
	}
	private at = -Infinity
	private pictures = 0
	private strength = 0

	hold(now: number, interval = 0) {
		if (this.motion.matches) this.at = -Infinity
		if (this.pictures <= 0 || now - this.at + interval > 42) return false
		this.pictures -= 1
		return true
	}

	punch(events: readonly Contact[], slot: number, now: number) {
		if (this.motion.matches) return 0
		for (const event of events) {
			const parry = event.n === 'parry'
			if ((event.source === slot || event.target === slot) && (parry || heavyContact(event))) {
				this.at = now
				this.pictures = parry ? 2 : 3
				this.strength = parry ? 0.021 : 0.032
			}
		}
		return this.strength * clamp(1 - (now - this.at) / 145) ** 2
	}
}
