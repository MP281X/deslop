import {assert, it} from '@effect/vitest'

import {Array, Cause, DateTime, Option, Result, Schema, String} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {savedRead} from '@deslop/runtime/client/snapshot'
import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'

import {Board, RidesError} from './contract.ts'
import {NativeShare, NativeShares, ShareId, settledShares, shownBoard} from './screen.ts'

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
	const refused = AsyncResult.failure(
		Cause.fail(AuthError.make({message: 'Refused', reason: AuthReason.cases.Refused.make({})}))
	)
	assert.isTrue(Option.isNone(shownBoard({...model, account: refused, board: AsyncResult.success(board)}).snapshot))
})

function shareId(n: number) {
	return ShareId.make(`00000000-0000-4000-8000-00000000000${n}`)
}

function answer(n: number, status: number, message = '', unmatched = Option.none<number>()) {
	return NativeShare.cases.Answered.make({id: shareId(n), message, status, unmatched})
}

it('says why each queued share needs a look, keeps proxy pages out and offers a resend only where it can help', () => {
	const report = settledShares(
		NativeShares.make({
			accepted: 1,
			queued: [
				NativeShare.cases.Sending.make({id: shareId(0)}),
				NativeShare.cases.Interrupted.make({id: shareId(1)}),
				answer(2, 0, 'The Internet connection appears to be offline.'),
				answer(3, 401, 'Session expired'),
				answer(4, 502, '<html><body>Bad gateway</body></html>'),
				answer(5, 422, 'Use booking text, an image or a PDF instead.'),
				answer(6, 413),
				answer(7, 200, '', Option.some(2)),
				answer(8, 200),
				answer(9, 503, String.repeat('x', 500))
			]
		})
	)
	assert.strictEqual(report.accepted, 1)
	assert.deepStrictEqual(
		Array.map(report.queued, share => [share.state, share.title, share.cause]),
		[
			['sending', '', ''],
			['failed', 'Booking unconfirmed', 'Check Trips before sending again. The upload stopped before Trips answered.'],
			[
				'failed',
				'Booking unconfirmed',
				'Check Trips before sending again. Trips couldn’t be reached. The Internet connection appears to be offline.'
			],
			['failed', 'Booking unconfirmed', 'Sign in to Trips before sending again.'],
			['failed', 'Booking unconfirmed', 'Trips is unavailable right now (HTTP 502).'],
			['refused', 'Booking not added', 'Use booking text, an image or a PDF instead.'],
			['refused', 'Booking not added', 'Trips couldn’t read this booking (HTTP 413).'],
			['taken', '2 cancellations not applied', 'No reservation in Trips matches it.'],
			['taken', 'Booking sent', 'Trips didn’t confirm what changed. Check the trip.'],
			['failed', 'Booking unconfirmed', `${String.repeat('x', 239)}…`]
		]
	)
})

it('reads the iPhone queue only as known shares with valid ids', () => {
	const replies = [
		`{"accepted":0,"queued":[{"_tag":"Answered","id":"${shareId(1)}","message":"","status":200,"unmatched":1}]}`,
		'{"accepted":0,"queued":[{"_tag":"Sending","id":"x"}]}',
		`{"accepted":0,"queued":[{"_tag":"Failed","id":"${shareId(1)}"}]}`
	]
	assert.deepStrictEqual(
		Array.map(replies, reply => Result.isSuccess(Schema.decodeResult(Schema.fromJsonString(NativeShares))(reply))),
		[true, false, false]
	)
})
