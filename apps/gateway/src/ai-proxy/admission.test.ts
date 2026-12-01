import {assert, it} from '@effect/vitest'

import {Effect, Exit, Scope, Semaphore} from 'effect'

import {admit} from './admission.ts'

it.effect(
	'refuses a second answer while a request still owns the slot and admits it after release',
	Effect.fnUntraced(function* () {
		const slots = yield* Semaphore.make(1)
		const scope = yield* Scope.fork(yield* Effect.scope)
		yield* Effect.provideService(admit(slots), Scope.Scope, scope)
		assert.strictEqual((yield* Effect.flip(Effect.scoped(admit(slots)))).status, 429)
		yield* Scope.close(scope, Exit.void)
		yield* Effect.scoped(admit(slots))
	}, Effect.scoped)
)
