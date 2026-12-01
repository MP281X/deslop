import {Boolean, Effect, Semaphore} from 'effect'

import {AiRefusalError} from './contract.ts'

// The permit belongs to the request scope, through the streamed answer, not just its headers.
export const admit = Effect.fnUntraced(function* (slots: Semaphore.Semaphore) {
	const admitted = yield* Effect.acquireRelease(Semaphore.takeIfAvailable(slots, 1), taken =>
		Boolean.match(taken, {onFalse: () => Effect.void, onTrue: () => Semaphore.release(slots, 1)})
	)
	if (!admitted) {
		return yield* AiRefusalError.make({message: 'Too many AI calls are in flight; retry shortly', status: 429})
	}
})
