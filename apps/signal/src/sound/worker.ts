// Module worker that makes every sound off the main thread, one after the other.
import {Effect, Schema} from 'effect'

import type {MadeSound, SoundWork, WantedSound} from './bank.ts'
import {Cue, renderCue} from './cue.ts'
import {WeatherKind, weatherSound} from './rain.ts'
import {renderSound} from './synth.ts'
import {SR} from './tone.ts'

import {serve} from '#stretch/workers.ts'

function make(wanted: WantedSound) {
	if (Schema.is(Cue)(wanted.kind)) return renderCue(wanted.kind, wanted.variant)
	if (Schema.is(WeatherKind)(wanted.kind)) return weatherSound(wanted.kind)
	return {rate: SR, samples: renderSound(wanted.kind, wanted.variant)}
}

// oxlint-disable-next-line repository/no-import-side-effects -- A worker is an entry of its own: loading it starts it.
serve<SoundWork>((wanted, answer) =>
	Effect.sync(() => {
		const made: MadeSound = {...wanted, ...make(wanted)}
		answer(made, [made.samples.buffer])
	})
)
