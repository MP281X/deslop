import {assert, it} from '@effect/vitest'

import {Cause, DateTime, Option} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {savedRead} from '@deslop/runtime/client/snapshot'
import {AuthError} from '@deslop/runtime/shared/auth'

import {Board, RidesError} from './contract.ts'
import {shownBoard} from './screen.ts'

const LAST_UPDATE = DateTime.makeUnsafe('2026-11-23T09:00:00Z')

it('shows the board saved or live, says which is not current, and stands through an outage but never a refusal', () => {
	const board = Board.make({documents: [], rides: []})
	const cause = Cause.fail(RidesError.make({message: 'The trips storage failed.'}))
	const model = {account: AsyncResult.success({}), reachable: true}
	const live = shownBoard({...model, board: AsyncResult.success(board)})
	assert.deepStrictEqual([live.local, live.stale, live.notice], [false, false, Option.none()])
	const away = shownBoard({...model, board: AsyncResult.success(board), reachable: false})
	assert.deepStrictEqual([away.local, away.stale], [false, true])
	const failed = shownBoard({
		...model,
		board: AsyncResult.failure(cause, {previousSuccess: Option.some(AsyncResult.success(board))})
	})
	assert.deepStrictEqual(
		[failed.local, failed.stale, failed.notice],
		[false, true, Option.some('The trips storage failed.')]
	)
	const unavailable = AsyncResult.failure(Cause.fail('Unavailable'))
	const saved = shownBoard({...model, account: unavailable, board: savedRead(board, LAST_UPDATE, {waiting: true})})
	assert.deepStrictEqual(
		[saved.local, saved.stale, saved.notice, saved.snapshot],
		[true, false, Option.none(), Option.some(board)]
	)
	const refused = AsyncResult.failure(Cause.fail(AuthError.make({message: 'Refused', reason: 'Refused'})))
	assert.isTrue(Option.isNone(shownBoard({...model, account: refused, board: AsyncResult.success(board)}).snapshot))
})
