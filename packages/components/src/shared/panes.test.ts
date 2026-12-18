import {assert, it} from '@effect/vitest'

import {Effect, Fiber, Function, Layer, Stream, SubscriptionRef} from 'effect'

import {DetailPane, reportDetailPane, stableOrder} from './panes.ts'

it.layer(Layer.effect(DetailPane, SubscriptionRef.make(0)))(test => {
	test.effect(
		'reports visible only while the drawn detail is mounted',
		Effect.fnUntraced(function* () {
			const pane = yield* DetailPane
			assert.strictEqual(yield* SubscriptionRef.get(pane), 0)
			const report = yield* Effect.forkScoped(Stream.runDrain(reportDetailPane))
			yield* SubscriptionRef.changes(pane).pipe(
				Stream.filter(count => count > 0),
				Stream.runHead
			)
			const other = yield* Effect.forkScoped(Stream.runDrain(reportDetailPane))
			yield* SubscriptionRef.changes(pane).pipe(
				Stream.filter(count => count === 2),
				Stream.runHead
			)
			yield* Fiber.interrupt(other)
			assert.strictEqual(yield* SubscriptionRef.get(pane), 1)
			yield* Fiber.interrupt(report)
			assert.strictEqual(yield* SubscriptionRef.get(pane), 0)
		})
	)
})

it('keeps the order the person saw while they hold the list, and re-sorts once they let go', () => {
	const sorted = ['web', 'db', 'new', 'api']
	const shown = ['api', 'gone', 'web', 'db']
	assert.deepStrictEqual(
		[
			stableOrder(sorted, {held: true, id: Function.identity, shown}),
			stableOrder(sorted, {held: false, id: Function.identity, shown})
		],
		[['api', 'web', 'db', 'new'], sorted]
	)
})
