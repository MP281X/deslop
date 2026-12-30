import {assert, it} from '@effect/vitest'

import {Deferred, Effect, Exit, Fiber, MutableRef} from 'effect'

import {ownDevice} from './device.ts'

class Device {
	readonly destroyed = MutableRef.make(0)

	destroy() {
		MutableRef.increment(this.destroyed)
	}
}

it.effect(
	'gives the device back when the programs made after it are refused',
	Effect.fnUntraced(function* () {
		const device = new Device()
		const opened = yield* ownDevice(Effect.succeed(device)).pipe(
			Effect.andThen(Effect.fail('refused')),
			Effect.scoped,
			Effect.exit
		)
		assert.deepStrictEqual(opened, Exit.fail('refused'))
		assert.strictEqual(device.destroyed.current, 1)
	})
)

it.effect(
	'gives back a device that comes when nobody waits for it any more',
	Effect.fnUntraced(function* () {
		const device = new Device()
		const asked = yield* Deferred.make<void>()
		const answer = yield* Deferred.make<Device>()
		const given = yield* Deferred.make<void>()
		const opening = yield* ownDevice(
			Deferred.succeed(asked, undefined).pipe(
				Effect.andThen(Deferred.await(answer)),
				Effect.ensuring(Deferred.succeed(given, undefined))
			)
		).pipe(Effect.scoped, Effect.forkChild)
		yield* Deferred.await(asked)
		yield* Fiber.interrupt(opening)
		assert.strictEqual(device.destroyed.current, 0)
		yield* Deferred.succeed(answer, device)
		yield* Deferred.await(given)
		yield* Effect.yieldNow
		assert.strictEqual(device.destroyed.current, 1)
	})
)
