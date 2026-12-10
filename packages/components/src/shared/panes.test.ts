import {assert, it} from '@effect/vitest'

import {Effect, Fiber, Function, Layer, Stream, SubscriptionRef} from 'effect'

import {DetailPane, reportDetailPane} from './panes.ts'

it.layer(Layer.effect(DetailPane, SubscriptionRef.make(false)))(test => {
	test.effect(
		'reports visible only while the drawn detail is mounted',
		Effect.fnUntraced(function* () {
			const pane = yield* DetailPane
			assert.isFalse(yield* SubscriptionRef.get(pane))
			const report = yield* Effect.forkScoped(Stream.runDrain(reportDetailPane))
			yield* SubscriptionRef.changes(pane).pipe(Stream.filter(Function.identity), Stream.runHead)
			assert.isTrue(yield* SubscriptionRef.get(pane))
			yield* Fiber.interrupt(report)
			assert.isFalse(yield* SubscriptionRef.get(pane))
		})
	)
})
