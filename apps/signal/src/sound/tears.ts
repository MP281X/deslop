// As long as Torn paper is torn open: the paper gives way as fast as the tear grows, and the fire is as loud as it is wide.
import {Array, HashSet, MutableHashMap, Option, pipe} from 'effect'

import {placed} from './coming.ts'
import type {Out} from './coming.ts'
import {slewParam, stopSource} from './lifecycle.ts'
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
	private fireLevel = 0
	private panValue = 0
	private paperLevel = 0
	private readonly release: () => void
	private rip = 0
	private time: number

	constructor(paper: Part, fire: Part, pan: StereoPannerNode, now: number, release: () => void) {
		this.paper = paper
		this.fire = fire
		this.pan = pan
		this.time = now
		this.release = release
	}

	// Whether the last fibre has just gone.
	sound(rip: number, place: {readonly gain: number; readonly pan: number}, now: number) {
		const dt = now - this.time
		if (dt >= 0.033) {
			const nextPaper = clamp((rip - this.rip) / dt / 1.8) * 0.85 * place.gain
			const nextFire = rip * rip * 0.6 * place.gain
			if (Math.abs(nextPaper - this.paperLevel) >= 0.004) {
				this.paperLevel = nextPaper
				slewParam(this.paper.gain.gain, nextPaper, now, 0.02)
			}
			if (Math.abs(nextFire - this.fireLevel) >= 0.004) {
				this.fireLevel = nextFire
				slewParam(this.fire.gain.gain, nextFire, now, 0.03)
			}
			if (Math.abs(place.pan - this.panValue) >= 0.01) {
				this.panValue = place.pan
				slewParam(this.pan.pan, place.pan, now, 0.04)
			}
			this.rip = rip
			this.time = now
		}
		const opened = rip > 0.97 && !this.open
		this.open = rip >= 0.5 && (this.open || opened)
		return opened
	}

	stop(now: number) {
		for (const part of [this.paper, this.fire]) {
			slewParam(part.gain.gain, 0, now, 0.03)
			stopSource(part.src, {onError: this.release, when: now + 0.3})
		}
	}

	dispose() {
		for (const part of [this.paper, this.fire]) stopSource(part.src)
		this.release()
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
		MutableHashMap.forEach(this.voices, voice => {
			voice.dispose()
		})
		MutableHashMap.clear(this.voices)
	}

	// Once a picture. Gives the bodies that have just torn open.
	follow(standing: readonly Standing[], out: Out, buffer: (kind: SoundKind) => Option.Option<AudioBuffer>) {
		const torn = Array.filter(standing, one => one.body.kind.glides && one.body.tear.rip >= 0.02)
		if (Array.isReadonlyArrayEmpty(torn) && MutableHashMap.isEmpty(this.voices)) return Array.empty<Standing>()
		const now: number = out.audio.currentTime
		if (!MutableHashMap.isEmpty(this.voices)) {
			const bodies = HashSet.fromIterable(Array.map(torn, one => one.body))
			MutableHashMap.forEach(this.voices, (voice, body) => {
				if (HashSet.has(bodies, body)) return
				voice.stop(now)
				MutableHashMap.remove(this.voices, body)
			})
		}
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
				out.tracker.room(2)
					? Option.zipWith(buffer('torn_tear'), buffer('torn_fire'), (paper, fire) => {
							const pan = out.audio.createStereoPanner()
							pan.connect(out.to)
							const paperPart = loop(paper, pan, out)
							const firePart = loop(fire, pan, out)
							const release = out.tracker.trackGroup(
								[paperPart.src, firePart.src],
								[paperPart.src, paperPart.gain, firePart.src, firePart.gain, pan]
							)
							const voice = new Voice(paperPart, firePart, pan, out.audio.currentTime, release)
							MutableHashMap.set(this.voices, body, voice)
							return voice
						})
					: Option.none<Voice>()
			)
		)
	}
}
