// As long as Torn paper is torn open: the paper gives way as fast as the tear grows, and the fire is as loud as it is wide.
import {Array, HashSet, MutableHashMap, Option, pipe} from 'effect'

import {placed} from './coming.ts'
import type {Out} from './coming.ts'
import type {SoundKind} from './synth.ts'

import type {Standing} from '#hands/subject.ts'
import type {Fighter} from '#rules/fighter.ts'
import {clamp} from '#rules/math.ts'

type Part = {readonly gain: GainNode; readonly src: AudioBufferSourceNode}

class Voice {
	readonly fire: Part
	open = false
	readonly pan: StereoPannerNode
	readonly paper: Part
	private rip = 0
	private time: number

	constructor(paper: Part, fire: Part, pan: StereoPannerNode, now: number) {
		this.paper = paper
		this.fire = fire
		this.pan = pan
		this.time = now
	}

	// Whether the last fibre has just gone.
	sound(rip: number, place: {readonly gain: number; readonly pan: number}, now: number) {
		const dt = now - this.time
		if (dt >= 0.033) {
			this.paper.gain.gain.setTargetAtTime(clamp((rip - this.rip) / dt / 1.8) * 0.85 * place.gain, now, 0.02)
			this.fire.gain.gain.setTargetAtTime(rip * rip * 0.6 * place.gain, now, 0.03)
			this.pan.pan.setTargetAtTime(place.pan, now, 0.04)
			this.rip = rip
			this.time = now
		}
		const opened = rip > 0.97 && !this.open
		this.open = rip >= 0.5 && (this.open || opened)
		return opened
	}

	stop(now: number) {
		for (const part of [this.paper, this.fire]) {
			part.gain.gain.setTargetAtTime(0, now, 0.03)
			part.src.stop(now + 0.3)
		}
	}
}

function loop(sample: AudioBuffer, pan: StereoPannerNode, out: Out) {
	const src = out.audio.createBufferSource()
	const gain = out.audio.createGain()
	src.buffer = sample
	src.loop = true
	gain.gain.value = 0
	src.connect(gain)
	gain.connect(pan)
	src.start(out.audio.currentTime)
	return {gain, src} satisfies Part
}

export class Tears {
	private readonly voices = MutableHashMap.empty<Fighter, Voice>()

	clear() {
		MutableHashMap.clear(this.voices)
	}

	// Once a picture. Gives the bodies that have just torn open.
	follow(standing: readonly Standing[], out: Out, buffer: (kind: SoundKind) => Option.Option<AudioBuffer>) {
		const now: number = out.audio.currentTime
		const torn = Array.filter(standing, one => one.body.kind.glides && one.body.tear.rip >= 0.02)
		const bodies = HashSet.fromIterable(Array.map(torn, one => one.body))
		MutableHashMap.forEach(this.voices, (voice, body) => {
			if (HashSet.has(bodies, body)) return
			voice.stop(now)
			MutableHashMap.remove(this.voices, body)
		})
		return Array.filter(torn, one =>
			Option.exists(this.voice(one.body, out, buffer), voice =>
				voice.sound(one.body.tear.rip, placed(one.at, out.ear), now)
			)
		)
	}

	private voice(body: Fighter, out: Out, buffer: (kind: SoundKind) => Option.Option<AudioBuffer>) {
		return pipe(
			this.voices,
			MutableHashMap.get(body),
			Option.orElse(() =>
				Option.zipWith(buffer('torn_tear'), buffer('torn_fire'), (paper, fire) => {
					const pan = out.audio.createStereoPanner()
					pan.connect(out.to)
					const voice = new Voice(loop(paper, pan, out), loop(fire, pan, out), pan, out.audio.currentTime)
					MutableHashMap.set(this.voices, body, voice)
					return voice
				})
			)
		)
	}
}
