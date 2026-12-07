import {assert, it} from '@effect/vitest'

import {Effect, Option} from 'effect'

import {TicketSource} from './contract.ts'
import {ImportIntent, bookingFile, emptyBooking, PickedBooking, startBooking} from './screen.ts'

it('opens a dropped booking in the Paste draft and refuses a second input until it finishes', () => {
	const input = bookingFile(
		Option.some(new PickedBooking(Effect.succeed(TicketSource.cases.pdf.make({pdf: Uint8Array.of(37)})), Option.none()))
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
	const draft = {...emptyBooking, open: true, text: 'Flight details I was still editing'}
	const input = ImportIntent.cases.Text.make({text: 'https://example.com/booking'})
	assert.deepStrictEqual(
		startBooking(draft, {dropped: true, input: Option.some(input)}),
		Option.some({draft: {...draft, state: 'importing' as const}, intent: Option.some(input)})
	)
})
