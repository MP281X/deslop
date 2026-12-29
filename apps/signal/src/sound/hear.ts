// One enemy or a crowd: at most two of the same sound from the
// same kind each second. Every third warning or cut is a fifth slower.
import {Array, Function, MutableHashMap, Number, Option, Struct, pipe} from 'effect'

import type {FightSound} from './fight.ts'
import {VOICES} from './voices.ts'

import type {Standing} from '#hands/subject.ts'
import {wet} from '#render/wet.ts'
import type {WireEvent} from '#rules/frame.ts'
import {NAMES} from '#rules/many.ts'
import {FRIENDS} from '#rules/wire.ts'

const ANSWER = ['block', 'parry', 'hurt', 'die', 'stagger', 'down', 'through']
// Only who strikes or is struck hears the ink world open and close.
const CRITS = ['crit', 'critend']
const VARY = ['cut', 'hurt', 'white', 'red']

function surfaceOf(standing: readonly Standing[], slot: number, options: {readonly wet: boolean}) {
	if (options.wet) return 'water'
	return pipe(
		standing,
		Array.findFirst(one => one.body.slot === slot),
		Option.map(one => {
			if (one.body.waterDepth > 0.04) return 'water' as const
			if (one.body.surface === 'sand') return 'sand' as const
			return one.body.surface === 'earth' ? ('grass' as const) : ('stone' as const)
		}),
		Option.getOrElse(Function.constant('stone' as const))
	)
}

function kindOf(standing: readonly Standing[], slot: number) {
	return pipe(
		standing,
		Array.findFirst(one => one.body.slot === slot),
		Option.map(one => one.body.kind.name),
		Option.getOrElse(Function.constant('first' as const))
	)
}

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
	hear(event: WireEvent, seconds: number, noise: Uint8Array, standing: readonly Standing[]) {
		if (event.n === 'wave') {
			this.sound.flight(event, seconds)
			return
		}
		const local = pipe(
			standing,
			Array.findFirst(one => one.nth === 0),
			Option.match({onNone: Function.constant(-1), onSome: one => one.body.slot})
		)
		const tells = Array.contains(ANSWER, event.n) ? event.target : event.source
		const foe = tells >= FRIENDS
		const kind = kindOf(standing, tells)
		const voices = VOICES[kind]
		if (event.n === 'die' && Option.isSome(voices.out)) return
		const voice = pipe(
			voices.drawn,
			Option.filter(() => event.n === 'step' && event.power < 0.7),
			Option.match({onNone: () => voices.says[event.n], onSome: Struct.get('step')})
		)
		const limit = this.limit(voice ?? `${event.n} ${kind}`)
		if (foe && !limit.allow(seconds) && event.n !== 'cutend') return
		if (Array.contains(CRITS, event.n) && event.source !== local && event.target !== local) return
		this.sound.event({
			at: [event.x, event.y, event.z],
			// On his left side.
			drawn: Array.some(
				standing,
				one =>
					one.body.slot === event.target &&
					(event.x - one.body.place.x) * Math.cos(one.body.yaw) > (event.z - one.body.place.z) * Math.sin(one.body.yaw)
			),
			m: NAMES[event.move],
			n: event.n,
			on: kindOf(standing, event.target),
			other: foe && Array.contains(VARY, event.n) && limit.third,
			p: event.power,
			surface: event.n === 'step' ? surfaceOf(standing, tells, {wet: wet(noise, event.x, event.z, seconds)}) : 'stone',
			target: event.target === local ? 'hero' : undefined,
			thing: event.thing,
			voice,
			who: foe ? 1 : 0
		})
	}
}
