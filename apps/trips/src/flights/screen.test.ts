import {assert, it} from '@effect/vitest'

import {Effect} from 'effect'

import {TicketSource} from './contract.ts'
import {ImportIntent, bookingFile, emptyBooking, offerTicket, startBooking} from './screen.ts'

it('opens a dropped booking in the Paste draft and refuses a second input until it finishes', () => {
	const input = bookingFile(offerTicket(Effect.succeed(TicketSource.cases.pdf.make({pdf: Uint8Array.of(37)}))))
	const pasted = startBooking({...emptyBooking, open: true}, {input})
	const dropped = startBooking(emptyBooking, {dropped: true, input})
	if (dropped === undefined) return assert.fail('Drop did not open the booking draft')
	assert.deepStrictEqual(dropped, pasted)
	assert.strictEqual(dropped.intent, input)
	assert.deepStrictEqual(startBooking(dropped.draft, {dropped: true, input}), {
		draft: {...dropped.draft, state: 'refused'}
	})
})

it('puts a dropped link through the same text import as a submitted Paste draft', () => {
	const link = 'https://example.com/booking'
	const pasted = startBooking({...emptyBooking, open: true, text: link}, {})
	assert.deepStrictEqual(
		startBooking(emptyBooking, {dropped: true, input: ImportIntent.cases.Text.make({text: link})}),
		pasted
	)
})
