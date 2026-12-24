import {assert, it} from '@effect/vitest'

import {DateTime, Option, Schema} from 'effect'

import {boardingCode} from './shared.ts'

import {Flight, FlightId, Place, Reservation} from '#flights/contract.ts'
import type {ReservationStatus} from '#flights/contract.ts'

const MILANO = Schema.decodeSync(Place)({city: 'Milano', code: 'MI', name: 'Milano Centrale', timeZone: 'UTC'})
const VERONA = Schema.decodeSync(Place)({city: 'Verona', code: 'VR', name: 'Verona Porta Nuova', timeZone: 'UTC'})

function train(id: string, number: string, status: ReservationStatus = 'confirmed') {
	return Flight.make({
		airline: 'Trenitalia',
		airlineCode: 'FR',
		arrives: DateTime.makeUnsafe('2026-12-21T22:24:00Z'),
		boardingAt: Option.none(),
		departs: DateTime.makeUnsafe('2026-12-21T21:10:00Z'),
		from: MILANO,
		id: FlightId.make(`00000000-0000-4000-8000-00000000000${id}`),
		live: Option.none(),
		mode: 'train',
		number,
		reservation: Reservation.make({boardingPass: false, status}),
		to: VERONA
	})
}

const FIRST = train('1', '9737')
const SECOND = train('2', '3522')

function code(src: string, text = '') {
	return {src, text}
}

it('splits one ticket for two trains by the number each page prints, and shows its one code on both without', () => {
	const pages = [{codes: [code('a', 'FR 9737'), code('b', 'RV 3522')], served: [FIRST, SECOND]}]
	assert.deepStrictEqual(
		[boardingCode(pages, FIRST), boardingCode(pages, SECOND)],
		[Option.some('a'), Option.some('b')]
	)
	const through = [{codes: [code('a', 'Milano – Udine')], served: [FIRST, SECOND]}]
	assert.deepStrictEqual(boardingCode(through, SECOND), Option.some('a'))
	// A number inside a longer one names no train, and a page that prints both belongs to neither alone.
	const other = [{codes: [code('a', 'FR 19737'), code('b', 'FR 9737 RV 3522')], served: [FIRST, SECOND]}]
	assert.deepStrictEqual(boardingCode(other, FIRST), Option.none())
})

it('never guesses between several codes, and takes the first ticket that holds one', () => {
	const several = {codes: [code('a'), code('b')], served: [FIRST]}
	assert.deepStrictEqual(boardingCode([several], FIRST), Option.none())
	const single = {codes: [code('c')], served: [FIRST]}
	assert.deepStrictEqual(boardingCode([several, single, {...single, codes: [code('d')]}], FIRST), Option.some('c'))
})

it('shows no code once the reservation is cancelled', () => {
	const cancelled = train('1', '9737', 'cancelled')
	assert.deepStrictEqual(boardingCode([{codes: [code('a')], served: [cancelled]}], cancelled), Option.none())
})
