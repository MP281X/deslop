import {assert, it} from '@effect/vitest'

import {Effect} from 'effect'

import {TicketSource} from './contract.ts'
import {ImportIntent, bookingFile, emptyBooking, PickedBooking, startBooking} from './screen.ts'

it('opens a dropped booking in the Paste draft and refuses a second input until it finishes', () => {
	const input = bookingFile(new PickedBooking(Effect.succeed(TicketSource.cases.pdf.make({pdf: Uint8Array.of(37)}))))
	const pasted = startBooking({...emptyBooking, open: true}, {input})
	const dropped = startBooking(emptyBooking, {dropped: true, input})
	if (dropped === undefined) return assert.fail('Drop did not open the booking draft')
	assert.deepStrictEqual(dropped, pasted)
	assert.strictEqual(dropped.intent, input)
	assert.deepStrictEqual(startBooking(dropped.draft, {dropped: true, input}), {
		draft: {...dropped.draft, state: 'refused'}
	})
})

it('imports a dropped link without replacing the open Paste draft', () => {
	const draft = {...emptyBooking, open: true, text: 'Flight details I was still editing'}
	const input = ImportIntent.cases.Text.make({text: 'https://example.com/booking'})
	assert.deepStrictEqual(startBooking(draft, {dropped: true, input}), {
		draft: {...draft, state: 'importing'},
		intent: input
	})
})
