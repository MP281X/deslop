// Module worker that makes every sound off the main thread, one after the other.
import {Effect} from 'effect'

import type {MadeSound, SoundWork} from './bank.ts'
import {SOUNDS} from './synth.ts'

import {serve} from '#stretch/workers.ts'

// oxlint-disable-next-line repository/no-import-side-effects -- A worker is an entry of its own: loading it starts it.
serve<SoundWork>((wanted, answer) =>
	Effect.sync(() => {
		const made: MadeSound = {...wanted, ...SOUNDS[wanted.kind](wanted.variant)}
		answer(made, [made.samples.buffer])
	})
)
