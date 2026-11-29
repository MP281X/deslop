import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Function, Option, Schema, Struct} from 'effect'

import {boardOf, nextBoardOf, nextHero, openedFlight, tripsOf} from './shared.ts'

import {FlightId, Flight, Place, PlaceCode, TravelTime} from '#flights/contract.ts'
import type {FlightTracking} from '#flights/contract.ts'

const BERGAMO = Schema.decodeSync(Place)({city: 'Bergamo', code: 'BGY', name: 'Milan Bergamo', timeZone: 'Europe/Rome'})
const STANSTED = Schema.decodeSync(Place)({
	city: 'London',
	code: 'STN',
	name: 'London Stansted',
	timeZone: 'Europe/London'
})
const DUBLIN = Schema.decodeSync(Place)({city: 'Dublin', code: 'DUB', name: 'Dublin', timeZone: 'Europe/Dublin'})
const NEWARK = Schema.decodeSync(Place)({city: 'New York', code: 'EWR', name: 'Newark', timeZone: 'America/New_York'})

function at(time: string) {
	return DateTime.makeUnsafe(`2026-11-23T${time}:00Z`)
}

function flight(id: string, number: string, from: Place, to: Place, departs: DateTime.Utc, arrives: DateTime.Utc) {
	return Struct.pick(
		Flight.make({
			airline: 'Ryanair',
			airlineCode: 'FR',
			arrives,
			boardingAt: Option.none(),
			confirmation: Option.none(),
			departs,
			from,
			id: FlightId.make(`${id}-0d0a-4a5e-9d8f-5b2a1c3d4e5f`),
			live: Option.none(),
			number,
			status: 'confirmed',
			to,
			travellers: []
		}),
		Struct.keys(Flight.fields)
	)
}

// FR 1234 Bergamo → Stansted 09:00–11:00, then FR 206 Stansted → Dublin 18:00–20:00.
const FIRST = flight('11111111', '1234', BERGAMO, STANSTED, at('09:00'), at('11:00'))
const SECOND = flight('22222222', '206', STANSTED, DUBLIN, at('18:00'), at('20:00'))
const DAY = [FIRST, SECOND]

it("opens the Live Activity's day link at the flight the day is at, while a flight's own link stays on it", () => {
	assert.deepStrictEqual(
		[
			openedFlight(DAY, {day: true, id: FIRST.id}, at('10:00')),
			openedFlight(DAY, {day: true, id: FIRST.id}, at('11:05')),
			openedFlight(DAY, {day: false, id: FIRST.id}, at('11:05'))
		],
		[FIRST.id, SECOND.id, FIRST.id]
	)
	// The board moves to the connection at landing, not an hour after it.
	assert.deepStrictEqual(
		Array.map([at('10:00'), at('11:05')], now => Option.map(boardOf(DAY, now), found => found.number)),
		[Option.some('1234'), Option.some('206')]
	)
})

it('never asks a connecting traveller to leave for the airport he landed at', () => {
	const travel = [TravelTime.make({airport: PlaceCode.make('STN'), minutes: 60})]
	assert.deepStrictEqual(
		Option.map(nextHero(DAY, at('12:01'), travel), hero => [hero.label, hero.value]),
		Option.some(['Gate for FR 206', 'Not yet'])
	)
})

it('keeps the change row of a connection across a date, from the whole day', () => {
	const overnight = flight('33333333', '1', NEWARK, STANSTED, DateTime.makeUnsafe('2026-11-22T23:00:00Z'), at('06:00'))
	const onward = flight('44444444', '2', STANSTED, DUBLIN, at('07:30'), at('08:59'))
	function rows(now: DateTime.Utc) {
		return Array.map(tripsOf([overnight, onward], now), trip => [
			trip.name,
			Array.map(trip.rows, row => Option.map(row.feeder, feeder => feeder.number))
		])
	}
	assert.deepStrictEqual(rows(at('05:00')), [['Dublin · 22–23 Nov', [Option.none(), Option.some('1')]]])
	// An hour after landing the flight in leaves the list; the change to the next one stays.
	assert.deepStrictEqual(rows(at('07:01')), [['Dublin · 23 Nov', [Option.some('1')]]])
})

function leg(id: string, from: Place, to: Place, day: string, departs: string, arrives: string) {
	return flight(
		id,
		id,
		from,
		to,
		DateTime.makeUnsafe(`2026-${day}T${departs}:00Z`),
		DateTime.makeUnsafe(`2026-${day}T${arrives}:00Z`)
	)
}

it('parts a round trip at the flight home and names it for the longest stay', () => {
	const legs = [
		leg('11111111', BERGAMO, STANSTED, '12-04', '09:00', '11:00'),
		leg('22222222', STANSTED, DUBLIN, '12-04', '18:00', '20:00'),
		leg('33333333', DUBLIN, STANSTED, '12-15', '09:00', '11:00'),
		leg('44444444', STANSTED, BERGAMO, '12-16', '09:00', '11:00'),
		leg('55555555', BERGAMO, NEWARK, '12-30', '09:00', '19:00')
	]
	assert.deepStrictEqual(
		Array.map(tripsOf(legs, at('00:00')), trip => [trip.name, trip.rows.length]),
		[
			['Dublin · 4–16 Dec', 4],
			['New York · 30 Dec', 1]
		]
	)
})

function tracking(fields: Partial<FlightTracking>) {
	return Option.some<FlightTracking>({
		aircraft: Option.none(),
		arrivalActual: Option.none(),
		arrivalEstimated: Option.none(),
		checkedAt: at('09:00'),
		departureActual: Option.none(),
		departureEstimated: Option.none(),
		departureGate: Option.none(),
		departureTerminal: Option.none(),
		inboundDelay: Option.none(),
		previousGate: Option.none(),
		providerId: Option.none(),
		state: 'scheduled',
		takeoffActual: Option.none(),
		...fields
	})
}

const PASSENGER = {
	boardingGroup: Option.some('3'),
	boardingPass: true,
	confirmation: Option.none<string>(),
	name: Option.none<string>(),
	seat: Option.some('14C'),
	status: 'confirmed' as const,
	ticket: Option.none<string>()
}

// The day with what the gates, seats and aircraft say, and the second flight's plane flying in late.
const FIRST_AT_GATE = {
	...FIRST,
	boardingAt: Option.some(at('08:30')),
	live: tracking({
		aircraft: Option.some('A320neo'),
		departureGate: Option.some('E38'),
		departureTerminal: Option.some('3')
	}),
	travellers: [PASSENGER]
}
const SECOND_LATE = {
	...SECOND,
	live: tracking({departureTerminal: Option.some('5'), inboundDelay: Option.some(Duration.minutes(20))})
}
const TRIP = [FIRST_AT_GATE, SECOND_LATE]

it('leads a laptop with the next step of a trip with a change to come, the gate beside its time', () => {
	assert.deepStrictEqual(
		Option.map(nextBoardOf(TRIP, at('08:00')), found => [
			found.hero.label,
			found.hero.value,
			found.hero.right,
			Option.getOrElse(found.line, Function.constant(''))
		]),
		Option.some(['FR 1234 boards', 'E38 · 09:30', 'in 30 min', 'Terminal 3 · seat 14C · group 3'])
	)
	assert.deepStrictEqual(
		Option.map(nextBoardOf(TRIP, at('08:45')), found => [found.hero.label, found.hero.right]),
		Option.some(['FR 1234 departs Bergamo', 'in 15 min'])
	)
	// Once the day is at its last flight there is no change left, so its board stays as the flight's.
	assert.isTrue(Option.isNone(nextBoardOf(TRIP, at('11:05'))))
})
