import {assert, it} from '@effect/vitest'

import {Array, Cause, DateTime, Option, Result, Schema, String} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {inZone} from '@deslop/components/format'
import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'

import {Board, FlightsError, ReadBoard} from './contract.ts'
import {NativeShare, NativeShares, ShareId, notCurrent, settledShares, shownBoard} from './screen.ts'

import {LocalBoard} from '#itinerary/contract.ts'

const LAST_UPDATE = DateTime.makeUnsafe('2026-11-23T09:00:00Z')
const UPDATED = `Last updated ${inZone(LAST_UPDATE, 'day')} at ${inZone(LAST_UPDATE, 'minute')}.`
const SAVED = `Showing saved trips while reconnecting. ${UPDATED}`

it('keeps the live board through an outage and calls it stale, never a saved one', () => {
	const board = ReadBoard.make({cut: Option.none(), documents: [], flights: []})

	const model = {account: AsyncResult.success({}), copy: Option.none(), reachable: true, waited: true}
	const live = shownBoard({...model, board: AsyncResult.success(board)})
	assert.deepStrictEqual([live.local, live.stale], [false, false])
	const disconnected = shownBoard({
		...model,
		board: AsyncResult.success(board, {timestamp: DateTime.toEpochMillis(LAST_UPDATE)}),
		reachable: false
	})
	assert.deepStrictEqual(
		[disconnected.snapshot, notCurrent(disconnected)],
		[Option.some(board), `Connection lost. Reconnecting… ${UPDATED}`]
	)
	const connected = shownBoard({...model, board: AsyncResult.success(board), reachable: true})
	assert.deepStrictEqual([connected.snapshot, notCurrent(connected)], [Option.some(board), undefined])
	const outage = shownBoard({
		...model,
		board: AsyncResult.failure(Cause.fail('Unavailable'), {
			previousSuccess: Option.some(AsyncResult.success(board, {timestamp: DateTime.toEpochMillis(LAST_UPDATE)}))
		})
	})
	const overdue = 'Live updates overdue. FR123 last checked 23 Nov at 08:15.'
	assert.strictEqual(notCurrent(outage, Option.some(overdue)), `Connection lost. Reconnecting… ${UPDATED} ${overdue}`)
	assert.strictEqual(notCurrent(connected, Option.some(overdue)), overdue)
	assert.deepStrictEqual([outage.local, outage.stale, Option.isSome(outage.snapshot)], [false, true, true])
})

it('distinguishes a server read failure from a disconnected device', () => {
	const message = 'The trips storage failed.'
	const cause = Cause.fail(FlightsError.make({message}))
	const board = ReadBoard.make({cut: Option.none(), documents: [], flights: []})
	const model = {account: AsyncResult.success({}), copy: Option.none(), reachable: true, waited: true}
	const initial = shownBoard({...model, board: AsyncResult.failure(cause)})
	assert.strictEqual(initial.failureReason, message)
	const retained = shownBoard({
		...model,
		board: AsyncResult.failure(cause, {
			previousSuccess: Option.some(AsyncResult.success(board, {timestamp: DateTime.toEpochMillis(LAST_UPDATE)}))
		})
	})
	assert.strictEqual(notCurrent(retained), `${message} ${UPDATED}`)
	assert.deepStrictEqual(retained.snapshot, Option.some(board))
})

it('shows the saved board at once, quietly at first, and never over a refusal or a live board', () => {
	const saved = LocalBoard.make({board: Board.make({documents: [], flights: []}), savedAt: LAST_UPDATE, signOut: false})
	const live = ReadBoard.make({cut: Option.none(), documents: [], flights: []})
	const launch = {
		account: AsyncResult.initial(),
		board: AsyncResult.initial(),
		copy: Option.some(saved),
		reachable: true
	}
	// A pending sign-in shows the saved board, with no notice until the first moments pass or the server is out of reach.
	const pending = shownBoard({...launch, waited: false})
	assert.deepStrictEqual([pending.local, pending.settling, notCurrent(pending)], [true, true, undefined])
	assert.strictEqual(notCurrent(shownBoard({...launch, waited: true})), SAVED)
	assert.strictEqual(notCurrent(shownBoard({...launch, reachable: false, waited: false})), SAVED)
	// An outage of the sign-in still shows it, and says so.
	const outage = shownBoard({...launch, account: AsyncResult.failure(Cause.fail('Unavailable')), waited: false})
	assert.deepStrictEqual([outage.local, notCurrent(outage), Option.isNone(outage.problem)], [true, SAVED, true])
	// A refusal hides it and is the problem shown.
	const refused = shownBoard({
		...launch,
		account: AsyncResult.failure(
			Cause.fail(AuthError.make({message: 'Refused', reason: AuthReason.cases.Refused.make({})}))
		),
		waited: true
	})
	assert.deepStrictEqual(
		[refused.local, Option.isSome(refused.problem), Option.isNone(refused.snapshot)],
		[false, true, true]
	)
	// The live board wins over the saved one.
	const current = shownBoard({...launch, board: AsyncResult.success(live), waited: false})
	assert.deepStrictEqual([current.local, current.snapshot], [false, Option.some(live)])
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
