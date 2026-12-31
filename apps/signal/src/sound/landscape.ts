// The land around him: water, wind and birds where they are, the ring of a boss, and now and then a phrase of music.
import {Array, Function, Number, Option, Predicate, Record, Schema} from 'effect'

import type {Bank} from './bank.ts'
import {overhear} from './country.ts'
import {PHRASES} from './cue.ts'
import type {Phrase} from './cue.ts'
import {direction, distance} from './ear.ts'
import {Loops} from './lifecycle.ts'
import type {Out} from './lifecycle.ts'
import type {Score} from './score.ts'
import {prng} from './tone.ts'

import {heroOf} from '#hands/subject.ts'
import type {Standing} from '#hands/subject.ts'
import {isBoss} from '#rules/encounter.ts'
import type {Spot} from '#rules/math.ts'

const SILENT = {gain: 0, pan: 0}
const EASES = {fades: 0.11, swells: 0.09}

type Part = typeof Part.Type
const Part = Schema.Literals(['bird', 'cascade', 'rapids', 'ridge', 'ring'])

export class Landscape {
	stone = false
	private readonly bank: Bank
	private battleUntil = 0
	private boss = false
	private call = 0
	private readonly calm = matchMedia('(prefers-reduced-motion: reduce)')
	private readonly loops: Loops<Part | Phrase>
	private next = 0
	private readonly out: Out
	private readonly random = prng(8723)
	private scene = Option.none<ReturnType<typeof overhear>>()
	private readonly score: Score
	private surveyAt = 0
	private variant = 0

	constructor(out: Out, bank: Bank, score: Score) {
		this.out = out
		this.bank = bank
		this.score = score
		this.loops = new Loops(out, 0.001)
	}

	private hold(part: Part, place: {readonly gain: number; readonly pan: number}, eases = EASES) {
		this.loops.hold(part, place, eases, () =>
			this.loops.begin(
				part,
				() => this.bank.get(part),
				() => ({loop: true})
			)
		)
	}

	private near(spot: Option.Option<Spot>, level: number) {
		return Option.match(spot, {
			onNone: () => SILENT,
			onSome: point => {
				const place = direction(this.out.ear, point, 21)
				return {gain: level * place.gain * (this.calm.matches ? 0.52 : 1), pan: place.pan}
			}
		})
	}

	private nature(scene: ReturnType<typeof overhear>, now: number) {
		const fall = direction(this.out.ear, scene.cascade, 34)
		this.hold('cascade', {...fall, gain: fall.gain * 0.32 * (this.calm.matches ? 0.52 : 1)})
		this.hold('rapids', this.near(scene.rapids, 0.23))
		this.hold('ridge', this.near(scene.ridge, 0.23))
		if (now < this.call && !this.loops.has('bird')) return
		this.loops.hold('bird', this.near(scene.bird, 0.16), EASES, () =>
			this.loops.begin(
				'bird',
				() => this.bank.get('bird'),
				() => ({rate: 1 + this.random() * 0.16})
			)
		)
		if (now >= this.call && this.loops.has('bird')) this.call = now + 11 + this.random() * 6
	}

	private music(now: number, clock: number) {
		const scale = this.calm.matches ? 0.35 : 1
		this.hold('ring', {gain: this.boss ? 0.46 * scale : 0, pan: 0}, {fades: 0.48, swells: 0.75})
		if (now < this.battleUntil || this.boss) {
			for (const phrase of Record.keys(PHRASES)) this.loops.hush(phrase, now, 0.16)
			return
		}
		Option.map(this.score.due(clock), phrase => {
			Option.map(
				this.loops.begin(phrase, () => this.bank.get(phrase, this.variant), Function.constant({rate: 1})),
				loop => {
					loop.voice.loud(0.28 * scale, now, 0.01)
					this.score.played(clock)
					this.variant = Math.floor(Number.increment(this.random()) * 1.5)
				}
			)
		})
	}

	// Whether he stands in the ring of a boss, a little beyond it once he is in, and whether blows fall close by.
	private fights(me: Standing, standing: readonly Standing[], now: number) {
		const alive = Array.filter(standing, one => one.body.kind.foe && !one.body.dead)
		const margin = this.boss ? 2 : 0
		this.boss =
			!me.body.dead &&
			Array.some(alive, one => one.body.kind.role === 'boss') &&
			Array.some(me.body.land.encounters, ring => isBoss(ring) && distance(me.at, ring.at) <= ring.radius + margin)
		if (Array.some(alive, one => distance(me.at, one.at) < 10 && (one.body.act.on || me.body.act.on))) {
			this.battleUntil = now + 3
		}
	}

	step(standing: readonly Standing[]) {
		const now: number = this.out.audio.currentTime
		if (now < this.next) return
		this.next = now + 0.05
		const me = Option.getOrUndefined(heroOf(standing))
		if (Predicate.isUndefined(me)) return
		const known = Option.filter(this.scene, () => now < this.surveyAt)
		if (Option.isNone(known)) this.surveyAt = now + 0.25
		const scene = Option.getOrElse(known, () => overhear(me.body.land, me.at))
		this.scene = Option.some(scene)
		this.stone = scene.stone
		this.nature(scene, now)
		this.fights(me, standing, now)
		// Score time survives autoplay re-unlock; AudioContext time starts at zero.
		const clock = performance.now() / 1000
		this.score.step(clock, {boss: this.boss, crest: scene.crest, fight: now < this.battleUntil, site: scene.site})
		this.music(now, clock)
	}
}
