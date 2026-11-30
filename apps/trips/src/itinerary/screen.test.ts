import {assert, it} from '@effect/vitest'

import {DateTime, Option, Schema} from 'effect'

import {boardingPass} from './screen.ts'

import {FlightId, Flight, FlightTracking, Place} from '#flights/contract.ts'

function at(time: string) {
	return DateTime.makeUnsafe(`2026-11-23T${time}:00Z`)
}

const BOOKED = {
	airline: 'Ryanair',
	airlineCode: 'FR',
	arrives: at('11:00'),
	boardingAt: Option.some(at('08:30')),
	departs: at('09:00'),
	from: Schema.decodeSync(Place)({code: 'BGY', name: 'Milan Bergamo', timeZone: 'Europe/Rome'}),
	id: FlightId.make('11111111-0d0a-4a5e-9d8f-5b2a1c3d4e5f'),
	number: '1234',
	to: Schema.decodeSync(Place)({code: 'STN', name: 'London Stansted', timeZone: 'Europe/London'}),
	travellers: []
}

function status(time: string, state: FlightTracking['state'], departure: string) {
	const now = at(time)
	const live = Schema.decodeSync(FlightTracking)({
		checkedAt: DateTime.toEpochMillis(now),
		departureEstimated: DateTime.toEpochMillis(at(departure)),
		state
	})
	const flight = Flight.make({...BOOKED, live: Option.some(live)})
	return boardingPass(flight, [flight], now, []).status
}

it('shows the phase and puts a departure delay beside it until landing', () => {
	assert.deepStrictEqual(
		[
			status('08:40', 'scheduled', '09:20'),
			status('08:55', 'scheduled', '09:20'),
			status('09:05', 'departed', '09:00'),
			status('09:25', 'departed', '09:20'),
			status('09:30', 'airborne', '09:20'),
			status('11:20', 'landed', '09:20')
		],
		[
			{problem: 'warning', text: 'Scheduled · Delayed 20 min'},
			{problem: 'warning', text: 'Boarding · Delayed 20 min'},
			{problem: undefined, text: 'Taxiing'},
			{problem: 'warning', text: 'Taxiing · Delayed 20 min'},
			{problem: 'warning', text: 'In the air · Delayed 20 min'},
			{problem: undefined, text: 'Landed'}
		]
	)
})
