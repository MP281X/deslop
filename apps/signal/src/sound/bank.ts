// The sounds of the fight and the weather. A worker makes them; until one is there it is not heard.
import {Array, MutableHashMap, Option, Predicate, pipe} from 'effect'

import type {Cue} from './cue.ts'
import type {WeatherKind} from './rain.ts'
import type {SoundKind} from './synth.ts'

export type WantedSound = {readonly kind: SoundKind | WeatherKind | Cue; readonly variant: number}
export type MadeSound = WantedSound & {readonly rate: number; readonly samples: Float32Array<ArrayBuffer>}

export class Bank {
	// By kind, a place for each variant: none while it is being made.
	private readonly made = MutableHashMap.empty<string, Option.Option<AudioBuffer>[]>()
	private readonly worker = new Worker(new URL('worker.ts', import.meta.url), {type: 'module'})
	constructor() {
		this.worker.addEventListener('message', (event: MessageEvent<MadeSound>) => {
			const sound: MadeSound = event.data
			const buffer = new AudioBuffer({length: sound.samples.length, numberOfChannels: 1, sampleRate: sound.rate})
			buffer.copyToChannel(sound.samples, 0)
			this.row(sound.kind)[sound.variant] = Option.some(buffer)
		})
	}
	close() {
		this.worker.terminate()
	}
	private row(kind: string) {
		return pipe(
			this.made,
			MutableHashMap.get(kind),
			Option.getOrElse(() => {
				const row = Array.empty<Option.Option<AudioBuffer>>()
				MutableHashMap.set(this.made, kind, row)
				return row
			})
		)
	}
	// The first of its kind stands in for a variant still being made.
	get(kind: SoundKind | WeatherKind | Cue, variant = 0) {
		const row = this.row(kind)
		const sound = row[variant]
		if (Predicate.isUndefined(sound)) {
			row[variant] = Option.none()
			this.worker.postMessage({kind, variant} satisfies WantedSound, {transfer: []})
		} else if (Option.isSome(sound)) {
			return sound
		}
		return row[0] ?? Option.none()
	}
}
