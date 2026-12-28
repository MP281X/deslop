// One first enemy or a crowd: at most two of the same sound from the
// same breed each second. Every third warning or cut is a fifth slower.
import {Array, MutableHashMap, Number, Option, pipe} from 'effect'

import type {FightSound} from './fight.ts'

import {wet} from '#render/wet.ts'
import type {WireEvent} from '#rules/frame.ts'
import {NAMES} from '#rules/many.ts'
import {FRIENDS} from '#rules/wire.ts'

const ANSWER = ['block', 'parry', 'hurt', 'die', 'stagger', 'down']
const VARY = ['cut', 'hurt', 'white', 'red']
class Limit {
	private older = -Infinity
	private last = -Infinity
	private count = 0
	allow(seconds: number) {
		if (seconds < this.last) {
			this.last = -Infinity
			this.older = -Infinity
		}
		if (seconds - this.older < 1) return false
		this.older = this.last
		this.last = seconds
		this.count = Number.increment(this.count)
		return true
	}
	get third() {
		return this.count % 3 === 0
	}
}

export class Hearing {
	private readonly limits = MutableHashMap.empty<string, Limit>()
	private readonly sound: FightSound
	constructor(sound: FightSound) {
		this.sound = sound
	}
	private limit(name: string) {
		return pipe(
			this.limits,
			MutableHashMap.get(name),
			Option.getOrElse(() => {
				const limit = new Limit()
				MutableHashMap.set(this.limits, name, limit)
				return limit
			})
		)
	}
	hear(event: WireEvent, seconds: number, noise: Uint8Array, local: number) {
		if (event.n === 'wave') {
			this.sound.flight(event, seconds)
			return
		}
		const foe = (Array.contains(ANSWER, event.n) ? event.target : event.source) >= FRIENDS
		const limit = this.limit(event.n)
		if (foe && !limit.allow(seconds) && event.n !== 'cutend') return
		if ((event.n === 'crit' || event.n === 'critend') && event.source !== local && event.target !== local) return
		this.sound.event({
			at: [event.x, event.y, event.z],
			m: NAMES[event.move],
			n: event.n,
			other: foe && Array.contains(VARY, event.n) && limit.third,
			p: event.power,
			surface: event.n === 'step' && wet(noise, event.x, event.z, seconds) ? 'water' : 'stone',
			target: event.target === local ? 'hero' : undefined,
			thing: event.thing,
			who: foe ? 1 : 0
		})
	}
}
