import {assert, it} from '@effect/vitest'

import {Effect, Fiber, Function, Layer, Option, Stream, SubscriptionRef} from 'effect'

import {DetailPane, paneState, reportDetailPane} from './panes.ts'

it('draws the default detail only with a split, and keeps a wide screen’s detail column while the app has one', () => {
	const folded = {height: 678, web: Option.none(), width: 466}
	const wide = {height: 982, web: Option.none(), width: 1512}
	const board = {hasDetail: true, id: Option.none<string>()}
	assert.isFalse(paneState(folded, board).detailVisible)
	assert.isTrue(paneState(wide, board).detailVisible)
	assert.isTrue(paneState(folded, {...board, id: Option.some('target')}).detailVisible)
	assert.isFalse(paneState(wide, {...board, hasDetail: false}).detailVisible)
})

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
