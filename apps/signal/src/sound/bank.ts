// The sounds of the fight and the weather. A worker makes them; until one is there it is not heard.
import {Function, MutableHashMap, Number, Option, pipe} from 'effect'

import type {SoundKind} from './synth.ts'
import {prng} from './tone.ts'
import type {Rendered} from './tone.ts'

import {hire} from '#stretch/workers.ts'
import type {Work} from '#stretch/workers.ts'
import {Workshop} from '#stretch/workshop.ts'

export type WantedSound = {readonly kind: SoundKind; readonly variant: number}
export type MadeSound = WantedSound & Rendered
export type SoundWork = Work<WantedSound, MadeSound>

function keyOf(sound: WantedSound) {
	return `${sound.kind} ${sound.variant}`
}

export class Bank {
	private readonly random = prng(0x51_6a_11_01)
	private readonly last = MutableHashMap.empty<SoundKind, number>()
	private readonly made = MutableHashMap.empty<string, AudioBuffer>()
	private readonly workshop = new Workshop<SoundWork>(fails =>
		hire(new Worker(new URL('worker.ts', import.meta.url), {type: 'module'}), {
			answers: sound => {
				const buffer = new AudioBuffer({length: sound.samples.length, numberOfChannels: 1, sampleRate: sound.rate})
				buffer.copyToChannel(sound.samples, 0)
				MutableHashMap.set(this.made, keyOf(sound), buffer)
				this.workshop.answers(keyOf(sound))
			},
			fails: () => {
				fails(performance.now())
			}
		})
	)

	close() {
		this.workshop.close()
	}

	// Another variant than the last time.
	next(kind: SoundKind) {
		// One of the three others of its four.
		const draw = Math.floor(Number.increment(this.random()) * 1.5)
		const variant = pipe(MutableHashMap.get(this.last, kind), Option.getOrElse(Function.constant(-1)), before =>
			draw < before ? draw : Number.increment(draw)
		)
		MutableHashMap.set(this.last, kind, variant)
		return this.get(kind, variant)
	}

	// The first of its kind stands in for a variant still being made.
	get(kind: SoundKind, variant = 0) {
		const wanted: WantedSound = {kind, variant}
		const key = keyOf(wanted)
		const sound = MutableHashMap.get(this.made, key)
		if (Option.isSome(sound)) return sound
		this.workshop.ask(key, performance.now(), wanted)
		return MutableHashMap.get(this.made, keyOf({kind, variant: 0}))
	}
}
