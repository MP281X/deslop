// The graphics chip goes with the scope that asked for it, whatever fails after it came.
import {Effect, Fiber, MutableRef} from 'effect'

import {standsStill} from '#stretch/signs.ts'

// Seconds the browser may take to hand over the graphics.
export const ANSWER = 5

// One that comes after the wait finds its scope closed and goes at once.
export const ownDevice = Effect.fn('Render.ownDevice')(function* <D extends {readonly destroy: () => void}, E, R>(
	request: Effect.Effect<D, E, R>
) {
	const requested = yield* Effect.forkDetach(
		Effect.acquireRelease(request, device =>
			Effect.sync(() => {
				device.destroy()
			})
		)
	)
	return yield* Effect.raceFirst(Fiber.join(requested), standsStill('The graphics', MutableRef.make(0), ANSWER))
})
