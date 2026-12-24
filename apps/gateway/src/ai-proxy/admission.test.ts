import {assert, it} from '@effect/vitest'

import {Effect, Exit, Scope, Semaphore} from 'effect'

import {admit} from './admission.ts'

it.effect(
	'refuses every other answer while a request still owns the slot and admits one after release',
	Effect.fnUntraced(function* () {
		const slots = yield* Semaphore.make(1)
		const scope = yield* Scope.fork(yield* Effect.scope)
		yield* Effect.provideService(admit(slots), Scope.Scope, scope)
		assert.strictEqual((yield* Effect.flip(Effect.scoped(admit(slots)))).status, 429)
		// A refused call gives back nothing: it never held the slot.
		assert.strictEqual((yield* Effect.flip(Effect.scoped(admit(slots)))).status, 429)
		yield* Scope.close(scope, Exit.void)
		yield* Effect.scoped(admit(slots))
	}, Effect.scoped)
)
