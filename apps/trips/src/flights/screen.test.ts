import {assert, it} from '@effect/vitest'

import {Cause, Effect, Option} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {FlightsError, TicketSource} from './contract.ts'
import type {ReadBoard} from './contract.ts'
import {ImportIntent, bookingFile, emptyBooking, PickedBooking, shownBoard, startBooking} from './screen.ts'

import {withAcknowledgement} from '#board/screen.ts'

it('opens a dropped booking in the Paste draft and refuses a second input until it finishes', () => {
	const input = bookingFile(
		Option.some(new PickedBooking(Effect.succeed(TicketSource.cases.pdf.make({pdf: Uint8Array.of(37)}))))
	)
	const pasted = startBooking({...emptyBooking, open: true}, {dropped: false, input: Option.some(input)})
	const dropped = startBooking(emptyBooking, {dropped: true, input: Option.some(input)})
	assert.isTrue(Option.isSome(dropped), 'Drop did not open the booking draft')
	assert.deepStrictEqual(dropped, pasted)
	assert.isTrue(Option.exists(dropped, capture => Option.exists(capture.intent, intent => intent === input)))
	assert.deepStrictEqual(
		Option.flatMap(dropped, capture => startBooking(capture.draft, {dropped: true, input: Option.some(input)})),
		Option.map(dropped, capture => ({draft: {...capture.draft, state: 'refused' as const}, intent: Option.none()}))
	)
})

it('imports a dropped link without replacing the open Paste draft', () => {
	const draft = {...emptyBooking, open: true}
	const input = ImportIntent.cases.Text.make({text: 'https://example.com/booking'})
	assert.deepStrictEqual(
		startBooking(draft, {dropped: true, input: Option.some(input)}),
		Option.some({draft: {...draft, state: 'importing' as const}, intent: Option.some(input)})
	)
})

it('keeps the live board through an outage and calls it stale, never a saved one', () => {
	const board: ReadBoard = {cut: Option.none(), documents: [], flights: []}

	const model = {account: AsyncResult.success({}), copy: Option.none(), reachable: true}
	const live = shownBoard({...model, board: AsyncResult.success(board)})
	assert.deepStrictEqual([live.local, live.stale], [false, false])
	const outage = shownBoard({
		...model,
		board: AsyncResult.failure(Cause.fail('Unavailable'), {previousSuccess: Option.some(AsyncResult.success(board))})
	})
	assert.deepStrictEqual([outage.local, outage.stale, Option.isSome(outage.snapshot)], [false, true, true])
})

it('preserves a newer acknowledgement on a failed read without overriding a new server epoch', () => {
	const older: ReadBoard = {cut: Option.some({epoch: 'one', revision: 2}), documents: [], flights: []}
	const latest = {...older, cut: Option.some({epoch: 'one', revision: 3})}
	const failed = AsyncResult.failure(Cause.fail(FlightsError.make({cause: Option.none(), message: 'Offline'})), {
		previousSuccess: Option.some(AsyncResult.success(older))
	})
	const saved = withAcknowledgement(failed, Option.some(latest))
	assert.isTrue(AsyncResult.isFailure(saved))
	assert.deepStrictEqual(AsyncResult.value(saved), Option.some(latest))
	const restarted = {...older, cut: Option.some({epoch: 'two', revision: 1})}
	assert.deepStrictEqual(
		AsyncResult.value(withAcknowledgement(AsyncResult.success(restarted), Option.some(latest))),
		Option.some(restarted)
	)
})
