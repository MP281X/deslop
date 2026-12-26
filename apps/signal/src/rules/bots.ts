// Players made of rules, who say whether a fight is one: a reader who watches the signs, and a masher who does not.
import {Number, Option} from 'effect'

import {secondsOf, signOf, wayTo} from './foe.ts'
import type {Foe} from './foe.ts'
import type {Hero} from './hero.ts'
import {nextDice, shown} from './math.ts'
import type {Timeline} from './timeline.ts'
import {ATTACKS, DT} from './timings.ts'

const STILL = {aim: 0, tilt: 0, turn: 0, u: 0, v: 0}
const NO_WAY = Option.none<readonly [number, number]>()

export class Reader {
	private answersAt = 0
	private blow = 0
	private dice: number
	private opened = 0

	constructor(seed: number) {
		this.dice = seed
	}

	private roll() {
		this.dice = nextDice(this.dice)
		return shown(this.dice)
	}

	play(hero: Hero, timeline: Timeline) {
		const foe: Foe = timeline.foe
		const at = hero.isFighting ? hero.duelist : hero.walker
		const way = wayTo(at, foe)
		const since = secondsOf(foe)
		const sign = signOf(foe)
		if (Option.isSome(sign) && this.blow !== foe.blow) {
			this.blow = foe.blow
			this.answersAt = ATTACKS[foe.attack].warn - 0.065 + (this.roll() - this.roll()) * 0.065
		}
		if (
			Option.isSome(sign) &&
			this.answersAt > 0 &&
			since >= this.answersAt &&
			(foe.target === hero.duelist.id || way.far < 3)
		) {
			this.answersAt = 0
			const side = [-way.z * 0.85 - way.x * 0.35, way.x * 0.85 - way.z * 0.35] as const
			if (Option.contains(sign, 'white')) hero.order({isDown: true, name: 'deflect', way: NO_WAY}, foe)
			else hero.order({isDown: true, name: 'dodge', way: Option.some(side)}, foe)
		}
		if (foe.action === 'open') {
			const left = (foe.lasts - foe.age) * DT
			const isFirst = this.opened !== foe.blow
			if (way.far < 3 && (isFirst || (foe.opened === 'parry' && since > 0.36 && left > 0.24 && !hero.isBusy))) {
				this.opened = foe.blow
				hero.order({isDown: true, name: 'cut', way: NO_WAY}, foe)
			}
			return way.far > 1.7 ? {...STILL, u: way.x, v: way.z} : STILL
		}
		if (way.far > 2.1) return {...STILL, u: way.x, v: way.z}
		return way.far < 1.65 ? {...STILL, u: way.x * -0.6, v: way.z * -0.6} : STILL
	}
}

export class Masher {
	private dice: number
	private waits = 0

	constructor(seed: number) {
		this.dice = seed
	}

	play(hero: Hero, timeline: Timeline) {
		const way = wayTo(hero.isFighting ? hero.duelist : hero.walker, timeline.foe)
		this.waits = Number.decrement(this.waits)
		if (this.waits <= 0) {
			this.dice = nextDice(this.dice)
			this.waits = 11 + 17 * shown(this.dice)
			hero.order({isDown: true, name: 'cut', way: NO_WAY}, timeline.foe)
		}
		return way.far > 1.5 ? {...STILL, u: way.x, v: way.z} : STILL
	}
}
