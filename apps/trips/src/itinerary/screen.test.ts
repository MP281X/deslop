import {assert, it} from '@effect/vitest'

import {Array, DateTime, Option, Schema} from 'effect'

import {SavedTrips, flightRoute, restoreTrips, savedTrips} from './contract.ts'
import {travelQuestion} from './screen.ts'

import {Board, FlightId, Flight, FlightTracking, Place, PlaceCode} from '#flights/contract.ts'
import {boardingPass} from '#pass/screen.ts'

const ROME = {city: 'Rome', code: 'FCO', name: 'Fiumicino', timeZone: 'Europe/Rome'}
const LONDON = {city: 'London', code: 'LHR', name: 'Heathrow', timeZone: 'Europe/London'}
const DUBLIN = {code: 'DUB', name: 'Dublin', timeZone: 'Europe/Dublin'}
const NEWARK = {code: 'EWR', name: 'Newark', timeZone: 'America/New_York'}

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

const NOW = DateTime.makeUnsafe('2026-11-23T09:00:00Z')

function leg(number: string, from: typeof Place.Encoded, to: typeof Place.Encoded, departs: string, arrives: string) {
	return {
		airline: 'British Airways',
		airlineCode: 'BA',
		arrives: DateTime.toEpochMillis(DateTime.makeUnsafe(arrives)),
		departs: DateTime.toEpochMillis(DateTime.makeUnsafe(departs)),
		from,
		id: `11111111-2222-4333-8444-000000000${number}`,
		number,
		to,
		travellers: []
	}
}

const FIRST = leg('101', ROME, LONDON, '2026-11-23T13:00:00Z', '2026-11-23T15:00:00Z')
const CONNECTION = leg('102', LONDON, DUBLIN, '2026-11-23T17:00:00Z', '2026-11-23T18:00:00Z')
const EXPIRED = leg('103', NEWARK, ROME, '2026-11-22T21:00:00Z', '2026-11-22T23:00:00Z')

it('offers the first upcoming journey’s departure airport, not a connection or an expired departure', () => {
	const board = Schema.decodeSync(Board)({flights: [CONNECTION, EXPIRED, FIRST], travel: []})
	assert.deepStrictEqual(travelQuestion(board, NOW, []), {airport: PlaceCode.make('FCO'), city: 'Rome'})
	assert.isUndefined(travelQuestion(board, DateTime.makeUnsafe('2026-11-23T12:00:00Z'), []))
})

it('skips an airport already asked about or saved, even when its connection is still ahead', () => {
	const asked = [PlaceCode.make('FCO')]
	const unsaved = Schema.decodeSync(Board)({flights: [FIRST, CONNECTION], travel: []})
	const saved = Schema.decodeSync(Board)({flights: [FIRST, CONNECTION], travel: [{airport: 'FCO', minutes: 45}]})
	assert.isUndefined(travelQuestion(unsaved, NOW, asked))
	assert.isUndefined(travelQuestion(saved, NOW, []))
})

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
	const route = flightRoute(FlightId.make(FIRST.id))
	const copy = savedTrips(board, route)
	assert.deepStrictEqual(Schema.encodeSync(SavedTrips)(copy).board.flights, [
		{
			airline: FIRST.airline,
			airlineCode: FIRST.airlineCode,
			arrives: FIRST.arrives,
			cancelled: true,
			departs: FIRST.departs,
			from: FIRST.from,
			id: FIRST.id,
			number: FIRST.number,
			to: FIRST.to
		}
	])
	const restored = restoreTrips(copy)
	assert.deepStrictEqual(restored.route, Option.some(route))

	const pass = boardingPass(
		Option.getOrThrow(Array.head(restored.board.flights)),
		restored.board.flights,
		NOW,
		[],
		false
	)
	assert.deepStrictEqual(pass.travellers, [])
	assert.strictEqual(pass.status?.text, 'Cancelled')
	assert.strictEqual(savedTrips({flights: [], travel: []}, route).path, '/')
})
