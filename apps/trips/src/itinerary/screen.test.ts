import {assert, it} from '@effect/vitest'

import {Array, DateTime, Option, Schema} from 'effect'

import {SavedTrips, restoreTrips, savedTrips} from './contract.ts'

import {Board, FlightId, Flight, FlightTracking, Place} from '#flights/contract.ts'
import {boardingPass} from '#pass/screen.ts'

const ROME = {city: 'Rome', code: 'FCO', name: 'Fiumicino', timeZone: 'Europe/Rome'}
const LONDON = {city: 'London', code: 'LHR', name: 'Heathrow', timeZone: 'Europe/London'}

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
	mode: 'flight' as const,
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
	return boardingPass(flight, [flight], now, [], {privateDetails: true}).status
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
			Option.some({problem: 'warning', text: 'Scheduled · Delayed 20 min'}),
			Option.some({problem: 'warning', text: 'Boarding · Delayed 20 min'}),
			Option.some({problem: undefined, text: 'Taxiing'}),
			Option.some({problem: 'warning', text: 'Taxiing · Delayed 20 min'}),
			Option.some({problem: 'warning', text: 'In the air · Delayed 20 min'}),
			Option.some({problem: undefined, text: 'Landed'})
		]
	)
})

const NOW = DateTime.makeUnsafe('2026-11-23T09:00:00Z')

const FIRST = {
	airline: 'British Airways',
	airlineCode: 'BA',
	arrives: DateTime.toEpochMillis(DateTime.makeUnsafe('2026-11-23T15:00:00Z')),
	departs: DateTime.toEpochMillis(DateTime.makeUnsafe('2026-11-23T13:00:00Z')),
	from: ROME,
	id: '11111111-2222-4333-8444-000000000101',
	mode: 'flight' as const,
	number: '101',
	to: LONDON,
	travellers: []
}

it('keeps the flight and drops every passenger field from a saved copy', () => {
	const board = Schema.decodeSync(Board)({
		flights: [
			{
				...FIRST,
				travellers: [
					{
						boardingGroup: '2',
						boardingPass: true,
						confirmation: 'PRIVATE',
						name: 'Private passenger',
						seat: '1A',
						status: 'cancelled',
						ticket: 'PRIVATE-TICKET'
					}
				]
			}
		],
		travel: []
	})
	const copy = savedTrips(board)
	assert.deepStrictEqual(Schema.encodeSync(SavedTrips)(copy).board.flights, [
		{
			airline: FIRST.airline,
			airlineCode: FIRST.airlineCode,
			arrives: FIRST.arrives,
			cancelled: true,
			departs: FIRST.departs,
			from: FIRST.from,
			id: FIRST.id,
			mode: 'flight',
			number: FIRST.number,
			to: FIRST.to
		}
	])
	const restored = restoreTrips(copy)

	const pass = boardingPass(Option.getOrThrow(Array.head(restored.flights)), restored.flights, NOW, [], {
		privateDetails: false
	})
	assert.deepStrictEqual(pass.travellers, [])
	assert.deepStrictEqual(
		Option.map(pass.status, found => found.text),
		Option.some('Cancelled')
	)
})
