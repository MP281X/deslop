import {Array, HashSet, MutableHashMap, Option, pipe} from 'effect'

import type {Ear} from './fight.ts'
import {slewParam, stopSource} from './lifecycle.ts'
import type {VoiceTracker} from './lifecycle.ts'
import type {SoundKind} from './synth.ts'

// A blow that is on its way: it moves with him and stays loud from afar.
// From outside the picture it is plainly on one side. Stopped, it is silent.
import {ROSTER} from '#figure/roster.ts'
import type {Standing} from '#hands/subject.ts'
import type {Act} from '#rules/act.ts'
import type {Fighter} from '#rules/fighter.ts'
import {clamp, larger, smaller} from '#rules/math.ts'

type Voice = {
	at: number
	readonly gain: GainNode
	gainValue: number
	readonly move: string
	readonly pan: StereoPannerNode
	panValue: number
	readonly release: () => void
	readonly src: AudioBufferSourceNode
	readonly till: number
}
export type Out = {
	readonly audio: AudioContext
	readonly ear: Ear
	readonly to: AudioNode
	readonly tracker: VoiceTracker
}

// What it was doing in the last picture, and whether its fall has been heard.
class Told {
	after = 0
	before = ''
	out = true
}

export function placed(at: Standing['at'], ear: Ear) {
	const dx = at.x - ear.ex
	const dz = at.z - ear.ez
	const distance = Math.hypot(dx, at.y - ear.ey, dz)
	const side = dx * ear.rx + dz * ear.rz
	const pan = clamp(side / larger(1.8, distance * 0.72), -0.85, 0.85)
	const sign = side < 0 ? -1 : 1
	return {
		gain: larger(0.8, 1 / (1 + larger(0, distance - 2.4) * 0.13)),
		pan: dx * ear.rz - dz * ear.rx < Math.abs(side) * 1.1 ? sign * larger(Math.abs(pan), 0.7) : pan
	}
}

export class Comings {
	private readonly voices = MutableHashMap.empty<Fighter, Voice>()
	private readonly told = new WeakMap<Fighter, Told>()

	clear() {
		MutableHashMap.forEach(this.voices, voice => {
			stopSource(voice.src)
			voice.release()
		})
		MutableHashMap.clear(this.voices)
	}

	private hush(body: Fighter, voice: Voice, now: number) {
		MutableHashMap.remove(this.voices, body)
		slewParam(voice.gain.gain, 0, now, 0.014)
		stopSource(voice.src, {onError: voice.release, when: now + 0.08})
	}

	// Once a picture. Gives the bodies that met the ground since the last one.
	follow(standing: readonly Standing[], out: Out, buffer: (kind: SoundKind) => Option.Option<AudioBuffer>) {
		const foes = Array.filter(standing, one => one.body.kind.foe)
		if (Array.isReadonlyArrayEmpty(foes) && MutableHashMap.isEmpty(this.voices)) return Array.empty<Standing>()
		if (!MutableHashMap.isEmpty(this.voices)) {
			const here = HashSet.fromIterable(Array.map(foes, one => one.body))
			const now: number = out.audio.currentTime
			MutableHashMap.forEach(this.voices, (voice, body) => {
				if (!HashSet.has(here, body) || voice.move !== body.act.name || now > voice.till) this.hush(body, voice, now)
			})
		}
		return Array.filter(foes, one => this.listen(one, out, buffer))
	}

	private listen(one: Standing, out: Out, buffer: (kind: SoundKind) => Option.Option<AudioBuffer>) {
		const act: Act = one.body.act
		const lead = Option.fromUndefinedOr(act.on ? ROSTER[one.body.kind.name].voice.leads[act.name] : undefined)
		const told = this.told.get(one.body) ?? new Told()
		this.told.set(one.body, told)
		if (act.t < 0.3 && (act.name !== told.before || act.t < told.after - 0.3)) {
			Option.map(lead, item => {
				Option.map(buffer(item.kind), sample => {
					this.begin(one, out, {most: item.most, sample})
				})
			})
		}
		pipe(
			this.voices,
			MutableHashMap.get(one.body),
			Option.map(voice => {
				const now: number = out.audio.currentTime
				if (now - voice.at < 0.033) return
				const place = placed(one.at, out.ear)
				const next = voice
				next.at = now
				if (Math.abs(place.pan - next.panValue) >= 0.01) {
					next.panValue = place.pan
					slewParam(next.pan.pan, place.pan, now, 0.03)
				}
				if (Math.abs(place.gain - next.gainValue) >= 0.01) {
					next.gainValue = place.gain
					slewParam(next.gain.gain, place.gain, now, 0.03)
				}
			})
		)
		told.before = act.name
		told.after = act.t
		const met = one.body.dead && !told.out && Option.exists(lead, item => act.t >= item.most)
		told.out = one.body.dead && (told.out || met)
		return met
	}

	private begin(one: Standing, out: Out, what: {readonly most: number; readonly sample: AudioBuffer}) {
		const warns = ROSTER[one.body.kind.name].voice.warns
		if (!out.tracker.room(1, {contact: warns})) return
		// The same blow begun anew.
		pipe(
			this.voices,
			MutableHashMap.get(one.body),
			Option.map(voice => {
				this.hush(one.body, voice, out.audio.currentTime)
			})
		)
		const act: Act = one.body.act
		const touch = warns ? act.contact : act.def.touch
		const left = touch > 0 ? (touch - act.t) / larger(0.1, act.rate) : what.most
		const long = larger(0.25, smaller(what.most, left))
		// A warning waits out a longer windup, so that it ends as the blow arrives.
		const starts = out.audio.currentTime + (warns ? larger(0, left - long) : 0)
		const src = out.audio.createBufferSource()
		const gain = out.audio.createGain()
		const pan = out.audio.createStereoPanner()
		const place = placed(one.at, out.ear)
		src.buffer = what.sample
		src.playbackRate.value = clamp(what.sample.duration / long, 0.7, 1.4)
		gain.gain.value = place.gain
		pan.pan.value = place.pan
		src.connect(gain)
		gain.connect(pan)
		pan.connect(out.to)
		const till = starts + long + 0.1
		const release = out.tracker.track(src, [src, gain, pan], {
			onDone: () => {
				if (
					pipe(
						this.voices,
						MutableHashMap.get(one.body),
						Option.exists(active => active.src === src)
					)
				) {
					MutableHashMap.remove(this.voices, one.body)
				}
			}
		})
		src.start(starts)
		MutableHashMap.set(this.voices, one.body, {
			at: out.audio.currentTime,
			gain,
			gainValue: place.gain,
			move: act.name,
			pan,
			panValue: place.pan,
			release,
			src,
			till
		})
	}
}
