import {assert, it} from '@effect/vitest'

import {DateTime, Option, Schema} from 'effect'

import {activityCodes, boardingCodes} from './shared.ts'

import {Ride, RideId, Place, Reservation} from '#rides/contract.ts'
import type {ReservationStatus} from '#rides/contract.ts'

const MILANO = Schema.decodeSync(Place)({city: 'Milano', name: 'Milano Centrale', timeZone: 'UTC'})
const VERONA = Schema.decodeSync(Place)({city: 'Verona', name: 'Verona Porta Nuova', timeZone: 'UTC'})

function train(id: string, number: string, status: ReservationStatus = 'confirmed') {
	return Ride.make({
		airline: 'Trenitalia',
		airlineCode: 'FR',
		arrives: DateTime.makeUnsafe('2026-12-21T22:24:00Z'),
		boardingAt: Option.none(),
		departs: DateTime.makeUnsafe('2026-12-21T21:10:00Z'),
		from: MILANO,
		id: RideId.make(`00000000-0000-4000-8000-00000000000${id}`),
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

it('splits one ticket for two trains by the number each page prints, and shows its codes on both without', () => {
	const pages = [{codes: [code('a', 'FR 9737'), code('b', 'RV 3522')], served: [FIRST, SECOND]}]
	assert.deepStrictEqual([boardingCodes(pages, FIRST), boardingCodes(pages, SECOND)], [['a'], ['b']])
	// The first train was deleted, and its page stays in the file.
	assert.deepStrictEqual(boardingCodes([{codes: pages[0]?.codes ?? [], served: [SECOND]}], SECOND), ['b', 'a'])
	const attached = [{codes: [code('a', 'FR 9737'), code('b', 'FR3522'), code('c', 'FR13522')], served: [FIRST, SECOND]}]
	assert.deepStrictEqual(boardingCodes(attached, SECOND), ['b'])
	// A train with no page of its own shows those that belong to no other.
	const unnamed = [{codes: [code('a', 'FR 9737'), code('b', 'REG 3522/0')], served: [FIRST, train('3', '3523')]}]
	assert.deepStrictEqual(boardingCodes(unnamed, train('3', '3523')), ['b'])
	const padded = [{codes: [code('a', 'FR9737'), code('b', 'FR0553')], served: [FIRST, train('3', '553')]}]
	assert.deepStrictEqual(boardingCodes(padded, train('3', '553')), ['b'])
	const through = [{codes: [code('a', 'Milano – Udine')], served: [FIRST, SECOND]}]
	assert.deepStrictEqual(boardingCodes(through, SECOND), ['a'])
	// A number inside a longer one names no train, and a page that prints both belongs to neither alone.
	const other = [{codes: [code('a', 'FR 19737'), code('b', 'FR 9737 RV 3522')], served: [FIRST, SECOND]}]
	assert.deepStrictEqual(boardingCodes(other, FIRST), ['a', 'b'])
	const mixed = [{codes: [...(pages[0]?.codes ?? []), code('c', 'FR 9737 RV 3522')], served: [FIRST, SECOND]}]
	assert.deepStrictEqual(boardingCodes(mixed, FIRST), ['a'])
})

it('shows every code of the first ticket that holds any', () => {
	const several = {codes: [code('a'), code('b')], served: [FIRST]}
	const single = {codes: [code('c')], served: [FIRST]}
	assert.deepStrictEqual(boardingCodes([{...single, codes: []}, several, single], FIRST), ['a', 'b'])
})

it('shows no code once the reservation is cancelled', () => {
	const cancelled = train('1', '9737', 'cancelled')
	assert.deepStrictEqual(boardingCodes([{codes: [code('a')], served: [cancelled]}], cancelled), [])
})

it('skips the ticket only for a single boarding code or one uniquely named page', () => {
	const own = code('a', 'FR9737')
	const ticket = {codes: [code('b', 'FR3522'), own], served: [FIRST, SECOND]}
	assert.deepStrictEqual(activityCodes([ticket], FIRST), ['a'])
	assert.deepStrictEqual(activityCodes([{...ticket, served: [SECOND]}], SECOND), ['b'])
	assert.deepStrictEqual(activityCodes([{...ticket, codes: [code('a'), code('b')]}], FIRST), [])
	assert.deepStrictEqual(activityCodes([{...ticket, codes: [own, own]}], FIRST), [])
	assert.deepStrictEqual(activityCodes([], FIRST), [])
})
