import {Array, MutableHashMap, Option, Predicate, Number, pipe, Schema} from 'effect'

import type {Bank} from './bank.ts'
import type {Out} from './coming.ts'
import {direction, distance, survey} from './country.ts'
import type {Cue} from './cue.ts'
import {slewParam, stopSource} from './lifecycle.ts'
import type {WeatherKind} from './rain.ts'
import {Score, Phrase} from './score.ts'
import {prng} from './tone.ts'

import type {Standing} from '#hands/subject.ts'

type Part = Cue | WeatherKind
type Voice = {readonly gain: GainNode; readonly pan: StereoPannerNode; readonly src: AudioBufferSourceNode}

export class Landscape {
	stone = false
	private readonly calm = matchMedia('(prefers-reduced-motion: reduce)')
	private readonly score = new Score()
	private readonly active = MutableHashMap.empty<Part, Voice>()
	private readonly random = prng(8723)
	private readonly bank: Bank
	private next = 0
	private call = 0
	private surveyAt = 0
	private battleUntil = 0
	private boss = false
	private scene = Option.none<ReturnType<typeof survey>>()

	constructor(bank: Bank) {
		this.bank = bank
	}
	private begin(out: Out, part: Part) {
		if (!out.tracker.room(1)) return Option.none<Voice>()
		const variant = Schema.is(Phrase)(part) ? Math.floor(Number.increment(this.random()) * 1.5) : 0
		return Option.map(this.bank.get(part, variant), buffer => {
			const src = out.audio.createBufferSource()
			const gain = out.audio.createGain()
			const pan = out.audio.createStereoPanner()
			src.buffer = buffer
			src.loop = part !== 'bird' && !Schema.is(Phrase)(part)
			gain.gain.value = 0
			if (part === 'bird') src.playbackRate.value = 1 + this.random() * 0.16
			src.connect(gain)
			gain.connect(pan)
			pan.connect(out.to)
			out.tracker.track(src, [src, gain, pan], {
				onDone: () => {
					if (
						pipe(
							this.active,
							MutableHashMap.get(part),
							Option.exists(voice => voice.src === src)
						)
					) {
						MutableHashMap.remove(this.active, part)
					}
				}
			})
			src.start()
			const voice = {gain, pan, src}
			MutableHashMap.set(this.active, part, voice)
			return voice
		})
	}
	private hush(part: Part, now: number, fade: number) {
		pipe(
			this.active,
			MutableHashMap.get(part),
			Option.map(voice => {
				MutableHashMap.remove(this.active, part)
				slewParam(voice.gain.gain, 0, now, fade)
				stopSource(voice.src, {when: now + fade * 6})
			})
		)
	}
	private hold(out: Out, part: Part, level: number, side = 0) {
		const now: number = out.audio.currentTime
		const swell = part === 'ring'
		if (level < 0.001) {
			this.hush(part, now, swell ? 0.48 : 0.11)
			return
		}
		pipe(
			this.active,
			MutableHashMap.get(part),
			Option.orElse(() => this.begin(out, part)),
			Option.map(voice => {
				slewParam(voice.gain.gain, level, now, swell ? 0.75 : 0.09)
				slewParam(voice.pan.pan, side, now, 0.07)
			})
		)
	}
	private nature(out: Out, scene: ReturnType<typeof survey>, now: number) {
		const fall = direction(out.ear, scene.cascade, 34)
		const scale = this.calm.matches ? 0.52 : 1
		this.hold(out, 'cascade', fall.gain * 0.32 * scale, fall.pan)
		for (const part of ['rapids', 'ridge', 'bird'] as const) {
			if (part === 'bird' && now < this.call && !MutableHashMap.has(this.active, part)) return
			const place = Option.match(scene[part], {
				onNone: () => ({gain: 0, pan: 0}),
				onSome: point => direction(out.ear, point, 21)
			})
			const level = part === 'bird' ? 0.16 : 0.23
			this.hold(out, part, level * place.gain * scale, place.pan)
			if (part === 'bird' && now >= this.call && MutableHashMap.has(this.active, part)) {
				this.call = now + 11 + this.random() * 6
			}
		}
	}
	private music(out: Out, now: number) {
		const scale = this.calm.matches ? 0.35 : 1
		this.hold(out, 'ring', this.boss ? 0.46 * scale : 0)
		if (now < this.battleUntil || this.boss) {
			for (const part of Phrase.literals) this.hush(part, now, 0.16)
			return
		}
		Option.map(this.score.due(now), part => {
			Option.map(this.begin(out, part), voice => {
				slewParam(voice.gain.gain, 0.28 * scale, now, 0.01)
				this.score.played(now)
			})
		})
	}
	step(out: Out, standing: readonly Standing[]) {
		const now: number = out.audio.currentTime
		if (now < this.next) return
		this.next = now + 0.05
		const me = Option.getOrUndefined(Array.findFirst(standing, one => one.nth === 0))
		if (Predicate.isUndefined(me)) return

		if (Option.isNone(this.scene) || now >= this.surveyAt) {
			this.scene = Option.some(survey(me.body.land, me.at))
			this.surveyAt = now + 0.25
		}
		const scene = Option.getOrUndefined(this.scene)
		if (Predicate.isUndefined(scene)) return
		this.stone = scene.stone
		this.nature(out, scene, now)
		const alive = Array.filter(standing, one => one.body.kind.foe && !one.body.dead)
		const margin = this.boss ? 2 : 0
		this.boss =
			!me.body.dead &&
			Array.some(alive, one => one.body.kind.name === 'doorman') &&
			Array.some(me.body.land.encounters, ring => !ring.stays && distance(me.at, ring.at) <= ring.radius + margin)
		if (Array.some(alive, one => distance(me.at, one.at) < 10 && (one.body.act.on || me.body.act.on))) {
			this.battleUntil = now + 3
		}
		const fight = now < this.battleUntil
		this.score.step(now, {...scene, boss: this.boss, fight})
		this.music(out, now)
	}
}
