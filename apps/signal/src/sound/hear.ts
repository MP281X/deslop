// From what happened to what is heard of it. One enemy or a crowd: at most two of the same sound from the same kind each
// second. Every third warning or cut is a fifth slower.
import {Array, MutableHashMap, Option, Predicate} from 'effect'

import type {FightSound} from './fight.ts'
import type {SoundKind} from './synth.ts'
import {SAYS, STEPS, WALLS} from './voices.ts'
import type {SayOptions, Voice} from './voices.ts'

import {ROSTER} from '#figure/roster.ts'
import type {Standing} from '#hands/subject.ts'
import type {EventName} from '#rules/events.ts'
import type {WireEvent} from '#rules/frame.ts'
import {ENEMY_KINDS, NAMES} from '#rules/kinds.ts'
import {clamp, larger} from '#rules/math.ts'
import {FRIENDS} from '#rules/wire.ts'

const ANSWER: readonly EventName[] = ['block', 'parry', 'die', 'stagger', 'limp', 'through']
const CRITS: readonly EventName[] = ['crit', 'critend']
// Heard through the ink world if a body has a warning of its own.
const WARNS: readonly EventName[] = ['white', 'red']
const VARY: readonly EventName[] = ['cut', 'white', 'red']

function alreadySpoken(event: WireEvent, voice: Voice) {
	if (event.n === 'die') return Option.isSome(voice.out)
	return voice.warns && Array.contains(WARNS, event.n) && Predicate.isNotUndefined(voice.leads[NAMES[event.move] ?? ''])
}

// Whoever has left already sounds like the first of them.
function kindOf(one: Option.Option<Standing>) {
	return Option.match(one, {onNone: () => ENEMY_KINDS[0].name, onSome: standing => standing.body.kind.name})
}

class Limit {
	private count = 0
	private last = -Infinity
	private older = -Infinity
	allow(seconds: number) {
		if (seconds < this.last) {
			this.last = -Infinity
			this.older = -Infinity
		}
		if (seconds - this.older < 1) return false
		this.older = this.last
		this.last = seconds
		this.count += 1
		return true
	}
	get third() {
		return this.count % 3 === 0
	}
}

// The edge meets a body: on his left side perhaps only the half of him that is drawn.
function hits(event: WireEvent, one: Option.Option<Standing>) {
	const voice: Voice = ROSTER[kindOf(one)].voice
	const struck = Option.getOrUndefined(voice.struck)
	if (Predicate.isNotUndefined(struck)) return {impact: true, kind: struck} satisfies SayOptions
	const isLeft = Option.exists(
		one,
		standing =>
			(event.x - standing.body.place.x) * Math.cos(standing.body.yaw) >
			(event.z - standing.body.place.z) * Math.sin(standing.body.yaw)
	)
	const land = Option.match(voice.drawn, {
		onNone: () => voice.land,
		onSome: drawn => (isLeft ? drawn.land : voice.land)
	})
	if (event.full) return {impact: true, kind: land.full, power: 1.15} satisfies SayOptions
	if (event.power >= 1.5) {
		return {impact: true, kind: land.heavy, power: 1.08} satisfies SayOptions
	}
	return {impact: true, kind: land.light} satisfies SayOptions
}

function steps(event: WireEvent, one: Option.Option<Standing>) {
	const power = clamp(event.power, 0.45, 1.35)
	const standing = Option.getOrUndefined(one)
	if (Predicate.isUndefined(standing)) return {kind: STEPS.stone, power} satisfies SayOptions
	const soft = larger(standing.body.snow, standing.body.marsh)
	return {
		gain: 1 - soft * 0.28,
		kind: standing.body.waterDepth > 0.04 ? 'step_water' : STEPS[standing.body.surface],
		power,
		rate: 1 - soft * 0.26
	} satisfies SayOptions
}

function impact(event: WireEvent) {
	if (event.n === 'shatter') return {...WALLS[event.material], gain: 1.3, rate: event.material === 'wood' ? 0.68 : 1.4}
	if (event.n !== 'wall') return SAYS[event.n]
	if (NAMES[event.move] === 'body') return {kind: 'land', power: event.power * 0.7, rate: 0.9} satisfies SayOptions
	return WALLS[event.material]
}

function shared(event: WireEvent, teller: Option.Option<Standing>, target: Option.Option<Standing>) {
	if (event.n === 'hit') return hits(event, target)
	if (event.n === 'step') return steps(event, teller)
	if (event.n === 'heavy' || event.n === 'cut') {
		return {kind: event.n === 'heavy' || event.power > 1.35 ? 'swing_heavy' : 'swing_light'} satisfies SayOptions
	}
	return impact(event)
}

// What a body says in its own way, if it has one.
function ownOf(event: WireEvent, voice: Voice) {
	const drawn = event.n === 'step' && event.power < 0.7 ? Option.getOrUndefined(voice.drawn) : undefined
	return drawn?.step ?? voice.says[event.n]
}

function own(event: WireEvent, kind: SoundKind) {
	return {
		kind,
		over: Array.contains(WARNS, event.n),
		power: event.n === 'step' ? clamp(event.power, 0.45, 1.35) : event.power
	} satisfies SayOptions
}

type Story = {
	readonly event: WireEvent
	readonly foe: boolean
	readonly limit: Limit
	readonly source: Option.Option<Standing>
	readonly target: Option.Option<Standing>
}

// Whoever is struck hears every blow, and only he and who struck him hear the ink world open and close.
function isHeard(story: Story, seconds: number) {
	const isStruck = Option.exists(story.target, one => one.nth === 0)
	if (story.foe && !(story.event.n === 'hit' && isStruck) && !story.limit.allow(seconds)) return false
	return isStruck || !Array.contains(CRITS, story.event.n) || Option.exists(story.source, one => one.nth === 0)
}

export class Hearing {
	private readonly limits = MutableHashMap.empty<string, Limit>()
	private readonly sound: FightSound
	constructor(sound: FightSound) {
		this.sound = sound
	}
	private limit(name: string) {
		const known = Option.getOrUndefined(MutableHashMap.get(this.limits, name))
		if (Predicate.isNotUndefined(known)) return known
		const limit = new Limit()
		MutableHashMap.set(this.limits, name, limit)
		return limit
	}
	hear(event: WireEvent, seconds: number, standing: readonly Standing[]) {
		function at(slot: number) {
			return Array.findFirst(standing, one => one.body.slot === slot)
		}
		const source = at(event.source)
		const target = at(event.target)
		const tells = Array.contains(ANSWER, event.n) ? event.target : event.source
		const teller = at(tells)
		const kind = kindOf(teller)
		const voice: Voice = ROSTER[kind].voice
		if (alreadySpoken(event, voice)) return
		const word = ownOf(event, voice)
		const limit = this.limit(word ?? `${event.n} ${kind}`)
		const foe = tells >= FRIENDS
		if (!isHeard({event, foe, limit, source, target}, seconds)) return
		const slower = foe && Array.contains(VARY, event.n) && limit.third ? {rate: 0.8} : {}
		const say = Predicate.isUndefined(word) ? shared(event, teller, target) : own(event, word)
		this.sound.event({
			at: {x: event.x, y: event.y, z: event.z},
			n: event.n,
			power: event.power,
			say: Option.map(Option.fromUndefinedOr(say), one => ({...one, ...slower})),
			source: event.source,
			target: event.target
		})
	}
}
