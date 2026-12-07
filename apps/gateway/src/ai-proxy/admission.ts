import {Effect, Semaphore} from 'effect'

import {AiRefusalError} from './contract.ts'

// The permit belongs to the request scope, through the streamed answer, not just its headers.
export const admit = Effect.fn('Admission.admit')(function* (slots: Semaphore.Semaphore) {
	if (
		!(yield* Effect.acquireRelease(Semaphore.takeIfAvailable(slots, 1), taken =>
			taken ? Semaphore.release(slots, 1) : Effect.void
		))
	) {
		return yield* AiRefusalError.make({message: 'Too many AI calls are in flight; retry shortly', status: 429})
	}
})
