import {assert, it} from '@effect/vitest'

import {Effect, Fiber, Function, Layer, Stream, SubscriptionRef, pipe} from 'effect'

import {DetailPane, paneState, reportDetailPane} from './model.ts'

it('draws the default detail only with a split, and keeps a wide screen’s detail column while the app has one', () => {
	const folded = {height: 678, width: 466}
	const wide = {height: 982, width: 1512}
	const board = {hasDetail: true, id: undefined}
	assert.isFalse(paneState(folded, board).detailVisible)
	assert.isTrue(paneState(wide, board).detailVisible)
	assert.isTrue(paneState(folded, {...board, id: 'target'}).detailVisible)
	assert.isFalse(paneState(wide, {...board, hasDetail: false}).detailVisible)
})

it.layer(Layer.effect(DetailPane, SubscriptionRef.make(false)))(test => {
	test.effect(
		'reports visible only while the drawn detail is mounted',
		Effect.fnUntraced(function* () {
			const pane = yield* DetailPane
			assert.isFalse(yield* SubscriptionRef.get(pane))
			const report = yield* Effect.forkScoped(Stream.runDrain(reportDetailPane))
			yield* pipe(SubscriptionRef.changes(pane), Stream.filter(Function.identity), Stream.runHead)
			assert.isTrue(yield* SubscriptionRef.get(pane))
			yield* Fiber.interrupt(report)
			assert.isFalse(yield* SubscriptionRef.get(pane))
		})
	)
})
