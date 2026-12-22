import {Effect, Fiber, pipe} from 'effect'

import type {DeleteProgress} from '@deslop/components/undo'

import {keyedLock} from './keyed-lock.ts'

// One item's delete and Undo take turns, since the server may run requests sent together in any order, such as while it asks who the caller is; other items never wait for them.
export const deletionOrder = Effect.map(keyedLock<string>(), inTurn => ({
	remove: inTurn,
	// An Undo while its delete is pending is sent at once, in case the page closes, and again once the delete ended, which settles it. One whose delete a list already showed landed waits for no answer.
	restore: <A, E, R>(id: string, progress: DeleteProgress, request: Effect.Effect<A, E, R>) => {
		if (progress === 'landed') return request
		if (progress === 'answered') return inTurn(id, request)
		return pipe(
			request,
			Effect.forkChild({startImmediately: true}),
			Effect.flatMap(early => inTurn(id, Effect.ensuring(request, Fiber.await(early))))
		)
	}
}))
