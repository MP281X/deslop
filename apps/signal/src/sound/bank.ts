// The sounds of the fight and the weather. A worker makes them; until one is there it is not heard.
import {MutableHashMap, Option} from 'effect'

import type {Cue} from './cue.ts'
import type {WeatherKind} from './rain.ts'
import type {SoundKind} from './synth.ts'

import {hire} from '#stretch/workers.ts'
import type {Work} from '#stretch/workers.ts'
import {Workshop} from '#stretch/workshop.ts'

export type WantedSound = {readonly kind: SoundKind | WeatherKind | Cue; readonly variant: number}
export type MadeSound = WantedSound & {readonly rate: number; readonly samples: Float32Array<ArrayBuffer>}
export type SoundWork = Work<WantedSound, MadeSound>

function keyOf(sound: WantedSound) {
	return `${sound.kind} ${sound.variant}`
}

export class Bank {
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

	// The first of its kind stands in for a variant still being made.
	get(kind: SoundKind | WeatherKind | Cue, variant = 0) {
		const wanted: WantedSound = {kind, variant}
		const key = keyOf(wanted)
		const sound = MutableHashMap.get(this.made, key)
		if (Option.isSome(sound)) return sound
		this.workshop.ask(key, performance.now(), wanted)
		return MutableHashMap.get(this.made, keyOf({kind, variant: 0}))
	}
}
