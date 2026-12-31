import {Array, Function, MutableHashMap, Number, Option, Predicate, Struct, pipe} from 'effect'

import type {FightSound} from './fight.ts'

// One enemy or a crowd: at most two of the same sound from the
// same kind each second. Every third warning or cut is a fifth slower.
import {ROSTER} from '#figure/roster.ts'
import type {Standing} from '#hands/subject.ts'
import type {WireEvent} from '#rules/frame.ts'
import {ENEMY_KINDS, NAMES} from '#rules/kinds.ts'
import {larger} from '#rules/math.ts'
import {FRIENDS} from '#rules/wire.ts'

const ANSWER = ['block', 'parry', 'die', 'stagger', 'limp', 'through']
// Only who strikes or is struck hears the ink world open and close.
const CRITS = ['crit', 'critend']
const CALLS = ['white', 'red']
const VARY = ['cut', 'white', 'red']
// Whoever has left already sounds like the first of them.
const UNKNOWN = ENEMY_KINDS[0].name

function kindOf(standing: readonly Standing[], slot: number) {
	return pipe(
		standing,
		Array.findFirst(one => one.body.slot === slot),
		Option.map(one => one.body.kind.name),
		Option.getOrElse(Function.constant(UNKNOWN))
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
	hear(event: WireEvent, seconds: number, standing: readonly Standing[]) {
		const local = pipe(
			standing,
			Array.findFirst(one => one.nth === 0),
			Option.match({onNone: Function.constant(-1), onSome: one => one.body.slot})
		)
		const tells = Array.contains(ANSWER, event.n) ? event.target : event.source
		const foe = tells >= FRIENDS
		const kind = kindOf(standing, tells)
		const voices = ROSTER[kind].voice
		if (event.n === 'die' && Option.isSome(voices.out)) return
		const move = NAMES[event.move] ?? ''
		if (voices.warns && Array.contains(CALLS, event.n) && Predicate.isNotUndefined(voices.leads[move])) return
		const voice = pipe(
			voices.drawn,
			Option.filter(() => event.n === 'step' && event.power < 0.7),
			Option.match({onNone: () => voices.says[event.n], onSome: Struct.get('step')})
		)
		const limit = this.limit(voice ?? `${event.n} ${kind}`)
		if (foe && !(event.n === 'hit' && event.target === local) && !limit.allow(seconds)) return
		if (Array.contains(CRITS, event.n) && event.source !== local && event.target !== local) return
		const walker = Array.findFirst(standing, one => one.body.slot === tells)
		this.sound.event({
			at: [event.x, event.y, event.z],
			// On his left side.
			drawn: Array.some(
				standing,
				one =>
					one.body.slot === event.target &&
					(event.x - one.body.place.x) * Math.cos(one.body.yaw) > (event.z - one.body.place.z) * Math.sin(one.body.yaw)
			),
			full: event.full,
			m: move,
			n: event.n,
			on: kindOf(standing, event.target),
			other: foe && Array.contains(VARY, event.n) && limit.third,
			p: event.power,
			softness: Option.match(walker, {
				onNone: Function.constant(0),
				onSome: one => larger(one.body.snow, one.body.marsh)
			}),
			source: event.source,
			surface:
				event.n === 'step'
					? pipe(
							walker,
							Option.map(one => {
								if (one.body.waterDepth > 0.04) return 'water' as const
								if (one.body.surface === 'sand') return 'sand' as const
								return one.body.surface === 'earth' ? ('grass' as const) : ('stone' as const)
							}),
							Option.getOrElse(Function.constant('stone' as const))
						)
					: 'stone',
			target: event.target,
			thing: event.thing,
			voice
		})
	}
}
