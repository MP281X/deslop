// Module worker that makes every sound off the main thread, one after the other.
import {Cause, Effect, Layer, Schema, Stream, pipe} from 'effect'

import type {MadeSound, WantedSound} from './bank.ts'
import {Cue, renderCue} from './cue.ts'
import {WeatherKind, weatherSound} from './rain.ts'
import {renderSound} from './synth.ts'
import {SR} from './tone.ts'

function make(wanted: WantedSound) {
	if (Schema.is(Cue)(wanted.kind)) return renderCue(wanted.kind, wanted.variant)
	if (Schema.is(WeatherKind)(wanted.kind)) return weatherSound(wanted.kind)
	return {rate: SR, samples: renderSound(wanted.kind, wanted.variant)}
}

// oxlint-disable-next-line repository/no-import-side-effects -- A worker is an entry of its own: loading it starts it.
pipe(
	Layer.effectDiscard(
		Stream.fromEventListener<MessageEvent<WantedSound>>(self, 'message').pipe(
			Stream.runForEach(event =>
				Effect.sync(() => {
					const made: MadeSound = {...event.data, ...make(event.data)}
					postMessage(made, {transfer: [made.samples.buffer]})
				})
			),
			// Whoever made this worker hears an error, and makes another.
			Effect.tapCause(cause => Effect.sync(() => reportError(Cause.squash(cause))))
		)
	),
	Layer.launch,
	Effect.runFork
)
