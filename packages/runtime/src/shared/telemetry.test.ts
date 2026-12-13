import {assert, it} from '@effect/vitest'

import {Context, Effect, Exit, Fiber, Function, Layer, Number, Option, Ref, Scope} from 'effect'

import {Headers} from 'effect/http'
import {OtlpExporter} from 'effect/observability'
import {TestClock} from 'effect/testing'

import {layerTelemetryRedaction, makeClientTelemetry} from './telemetry.ts'

it.effect(
	'redacts credential headers from telemetry',
	Effect.fnUntraced(function* () {
		const names = Context.get(yield* Layer.build(layerTelemetryRedaction), Headers.CurrentRedactedNames)
		assert.include(names, 'authorization')
		assert.include(names, 'cookie')
		assert.include(names, 'set-cookie')
		assert.include(names, 'x-api-key')
	})
)

it.effect(
	'drains the exporters when the page or app is left, within two seconds',
	Effect.fnUntraced(function* () {
		const drained = yield* Ref.make(0)
		const flusher = OtlpExporter.Flusher.of({
			// An export takes time: one forked into the closing scope would be interrupted before it ends.
			flush: Effect.andThen(Effect.sleep('100 millis'), Ref.update(drained, Number.increment)),
			register: () => Effect.void
		})
		const scope = yield* Scope.make()
		const client = yield* makeClientTelemetry()
		yield* Scope.provide(
			client.connect(
				Context.make(OtlpExporter.Flusher, flusher),
				Option.some(() => Function.constUndefined)
			),
			scope
		)
		const left = yield* Effect.forkChild(Scope.close(scope, Exit.void))
		yield* TestClock.adjust('100 millis')
		yield* Fiber.join(left)
		assert.strictEqual(yield* Ref.get(drained), 1)

		// A stalled exporter does not hold the leave.
		const stalled = yield* Scope.make()
		yield* Scope.provide(
			client.connect(
				Context.make(OtlpExporter.Flusher, OtlpExporter.Flusher.of({flush: Effect.never, register: () => Effect.void})),
				Option.some(() => Function.constUndefined)
			),
			stalled
		)
		const leaving = yield* Effect.forkChild(Scope.close(stalled, Exit.void))
		yield* TestClock.adjust('2 seconds')
		yield* Fiber.join(leaving)
	})
)
