import {assert, it} from '@effect/vitest'

import {Cause, Effect, Option} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {TicketSource} from './contract.ts'
import type {ReadBoard} from './contract.ts'
import {ImportIntent, bookingFile, emptyBooking, PickedBooking, shownBoard, startBooking} from './screen.ts'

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
