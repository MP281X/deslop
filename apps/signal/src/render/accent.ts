// Hold the displayed contact, never the input, audio or simulation clock.
import {Array, Option, pipe} from 'effect'

import {HERO_KIND, motionOf} from '#rules/kinds.ts'
import {clamp} from '#rules/math.ts'
import {FRIENDS} from '#rules/wire.ts'

const HEAVY = {pictures: 3, strength: 0.032} as const
const PARRY = {pictures: 2, strength: 0.021} as const

export type Contact = {readonly move: number; readonly n: string; readonly source: number; readonly target: number}

function heavyContact(event: Contact) {
	return event.n === 'hit' && event.source < FRIENDS && motionOf(HERO_KIND, event.move).heavy
}

export class Accent {
	private readonly motion: Pick<MediaQueryList, 'matches'>
	constructor(motion: Pick<MediaQueryList, 'matches'>) {
		this.motion = motion
	}
	private at = -Infinity
	private pictures = 0
	private held: typeof HEAVY | typeof PARRY = HEAVY

	hold(now: number, interval = 0) {
		if (this.motion.matches) this.at = -Infinity
		if (this.pictures <= 0 || now - this.at + interval > 42) return false
		this.pictures -= 1
		return true
	}

	punch(events: readonly Contact[], slot: number, now: number) {
		if (this.motion.matches) return 0
		pipe(
			events,
			Array.findLast(
				event => (event.source === slot || event.target === slot) && (event.n === 'parry' || heavyContact(event))
			),
			Option.map(event => {
				this.at = now
				this.held = event.n === 'parry' ? PARRY : HEAVY
				this.pictures = this.held.pictures
			})
		)
		return this.held.strength * clamp(1 - (now - this.at) / 145) ** 2
	}
}
