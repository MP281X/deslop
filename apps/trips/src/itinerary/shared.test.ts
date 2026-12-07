import {assert, it} from '@effect/vitest'

import {Array, DateTime, Effect, Function, Option, Schema, Struct, pipe} from 'effect'

import {TestClock} from 'effect/testing'

import {flightDisappeared} from './contract.ts'
import {nextBoardOf, nextHero} from './shared.ts'

import {boardOf, openedFlight, pastOf, tripsOf} from '#connections/shared.ts'
import {FlightId, Flight, Place, PlaceCode, TravelTime} from '#flights/contract.ts'
import type {FlightTracking} from '#flights/contract.ts'
import {nextGateExpiry} from '#flights/shared.ts'
import {dayAt} from '#itinerary/screen.ts'
import {boardingPass} from '#pass/screen.ts'
import {alertsOf} from '#push/policy.ts'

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
	return Flight.make({
		airline: 'Ryanair',
		airlineCode: 'FR',
		arrives,
		boardingAt: Option.none(),
		departs,
		from,
		id: FlightId.make(`${id}-0d0a-4a5e-9d8f-5b2a1c3d4e5f`),
		live: Option.none(),
		mode: 'flight',
		number,
		to,
		travellers: []
	})
}

function edit(base: Flight, changes: Partial<Flight>) {
	return Flight.make({...Struct.pick(base, Struct.keys(Flight.fields)), ...changes})
}

// FR 1234 Bergamo → Stansted 09:00–11:00, then FR 206 Stansted → Dublin 18:00–20:00.
const FIRST = flight('11111111', '1234', BERGAMO, STANSTED, at('09:00'), at('11:00'))
const SECOND = flight('22222222', '206', STANSTED, DUBLIN, at('18:00'), at('20:00'))
const DAY = [FIRST, SECOND]

it('leaves the selected flight alone unless it was on the board and then disappeared', () => {
	assert.isTrue(flightDisappeared([SECOND], Option.some(DAY), Option.some(FIRST.id)))
	assert.isFalse(flightDisappeared([SECOND], Option.some(DAY), Option.some(SECOND.id)))
	assert.isFalse(flightDisappeared([SECOND], Option.some([]), Option.some(FIRST.id)))
	assert.isFalse(flightDisappeared([SECOND], Option.none(), Option.some(FIRST.id)))
})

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
			Array.map(trip.rows, row => Option.map(row.feeder, Struct.get('number')))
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
		previousGate: Option.none(),
		providerId: Option.none(),
		state: 'scheduled',
		stops: Option.none(),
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

// The day with what the gates, seats and aircraft say.
const FIRST_AT_GATE = edit(FIRST, {
	boardingAt: Option.some(at('08:30')),
	live: tracking({
		aircraft: Option.some('A320neo'),
		departureGate: Option.some('E38'),
		departureTerminal: Option.some('3')
	}),
	travellers: [PASSENGER]
})

const TRIP = [FIRST_AT_GATE, edit(SECOND, {live: tracking({departureTerminal: Option.some('5')})})]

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

it('gives an interleaved connection one feeder on the list, pass and day', () => {
	const all = [
		flight('44444444', '207', STANSTED, BERGAMO, at('19:00'), at('22:00')),
		SECOND,
		flight('33333333', '205', NEWARK, DUBLIN, at('10:00'), at('16:00')),
		FIRST
	]
	const afterLanding = at('11:05')
	const travel = [TravelTime.make({airport: PlaceCode.make('STN'), minutes: 60})]
	assert.deepStrictEqual(
		pipe(
			tripsOf(all, at('08:00')),
			Array.flatMap(trip => trip.rows),
			Array.filter(row => Option.isSome(row.feeder)),
			Array.map(row => row.flight.id)
		),
		[SECOND.id]
	)
	assert.strictEqual(openedFlight(all, {day: true, id: FIRST.id}, afterLanding), SECOND.id)
	assert.deepStrictEqual(
		Option.flatMap(
			boardingPass(FIRST, all, afterLanding, travel, {privateDetails: true}).connection,
			found => found.target
		),
		Option.some(SECOND.id)
	)
	assert.isFalse(boardingPass(SECOND, all, afterLanding, travel, {privateDetails: true}).toAirport)
})

it.effect(
	'drops an expired gate at the airport on both halves of the board and on the pass',
	Effect.fnUntraced(function* () {
		const gate = edit(FIRST_AT_GATE, {live: tracking({checkedAt: at('08:14'), departureGate: Option.some('E38')})})
		const all = [gate, SECOND]
		yield* TestClock.setTime(DateTime.toEpochMillis(at('08:26')))
		const boundary = yield* DateTime.now
		assert.strictEqual(dayAt(gate, all, boundary, []).hero.value, 'E38')
		assert.isTrue(Option.exists(nextBoardOf(all, boundary), board => board.hero.value === 'E38 · 09:30'))
		assert.deepStrictEqual(nextGateExpiry(all, boundary), Option.some(DateTime.addDuration(boundary, '1 millis')))
		yield* TestClock.adjust('1 millis')
		const expired = yield* DateTime.now
		assert.strictEqual(dayAt(gate, all, expired, []).hero.value, 'Not yet')
		assert.isTrue(Option.exists(nextBoardOf(all, expired), board => board.hero.value === '09:30'))
		assert.deepStrictEqual(nextGateExpiry(all, expired), Option.none())
		assert.isFalse(Array.some(alertsOf(gate, expired, {flights: all, travel: []}), alert => alert.category === 'gate'))
		assert.strictEqual(
			pipe(
				Array.findFirst(
					boardingPass(gate, all, expired, [], {privateDetails: true}).facts,
					fact => fact.label === 'Gate'
				),
				Option.map(fact => fact.value),
				Option.getOrUndefined
			),
			'—'
		)
	})
)

it.effect(
	'does not put a known-airborne leg in Past when its estimate or the local day has passed',
	Effect.fnUntraced(function* () {
		const flying = edit(FIRST, {live: tracking({state: 'airborne'})})
		yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe('2026-11-24T00:01:00+01:00')))
		const now = yield* DateTime.now
		assert.deepStrictEqual(pastOf([flying], now), [])
		assert.strictEqual(openedFlight([flying, SECOND], {day: true, id: FIRST.id}, now), FIRST.id)
		assert.deepStrictEqual(
			Option.map(boardingPass(flying, [flying], now, [], {privateDetails: true}).status, found => found.text),
			Option.some('Updated 10:00')
		)
		assert.deepStrictEqual(pastOf([FIRST], now), [FIRST])
		const arrived = edit(flying, {live: tracking({arrivalActual: Option.some(at('22:30')), state: 'landed'})})
		assert.deepStrictEqual(pastOf([arrived], now), [])
		yield* TestClock.adjust('30 minutes')
		assert.deepStrictEqual(pastOf([arrived], yield* DateTime.now), [arrived])
	})
)

it('gives the next flight the lead once an overdue airborne report expires, without assuming a landing', () => {
	const overdue = edit(flight('33333333', '205', BERGAMO, STANSTED, at('00:10'), at('02:19')), {
		live: tracking({checkedAt: at('00:44'), state: 'airborne'})
	})
	const independent = flight('44444444', '207', NEWARK, DUBLIN, at('06:24'), at('12:45'))
	const onward = edit(independent, {from: STANSTED})
	const now = at('05:12')
	assert.strictEqual(Option.getOrUndefined(boardOf([overdue, independent], now))?.id, independent.id)
	const connected = [overdue, onward]
	assert.strictEqual(Option.getOrUndefined(boardOf(connected, now))?.id, onward.id)
	assert.strictEqual(Option.getOrUndefined(nextHero(connected, now, []))?.label, 'Gate for FR 207')
	assert.strictEqual(openedFlight(connected, {day: true, id: overdue.id}, now), onward.id)
	const day = dayAt(overdue, connected, now, [])
	assert.strictEqual(day.hero.label, 'Lands in London')
	assert.strictEqual(day.hero.right, 'estimate passed')
	assert.deepStrictEqual(
		Option.map(boardingPass(overdue, connected, now, [], {privateDetails: true}).status, found => found.text),
		Option.some('Updated 01:44')
	)
	assert.deepStrictEqual(pastOf(connected, now), [])

	const recent = edit(overdue, {live: tracking({checkedAt: at('04:16'), state: 'airborne'})})
	assert.strictEqual(Option.getOrUndefined(boardOf([recent, onward], at('04:25')))?.id, recent.id)
	assert.strictEqual(Option.getOrUndefined(nextHero([recent, onward], at('04:25'), []))?.label, 'Lands in London')

	const lateReport = edit(overdue, {live: tracking({checkedAt: at('04:22'), state: 'airborne'})})
	assert.strictEqual(Option.getOrUndefined(boardOf([lateReport, onward], at('04:54')))?.id, lateReport.id)
	assert.strictEqual(Option.getOrUndefined(boardOf([lateReport, onward], at('04:55')))?.id, onward.id)
	assert.deepStrictEqual(
		Option.map(
			boardingPass(lateReport, [lateReport, onward], at('04:55'), [], {privateDetails: true}).status,
			found => found.text
		),
		Option.some('Updated 05:22')
	)
})

it('keeps the onward flight but stops quoting a change time after the inbound diverts', () => {
	const diverted = edit(FIRST, {live: tracking({state: 'diverted'})})
	const all = [diverted, SECOND]
	const now = at('10:00')
	assert.strictEqual(openedFlight(all, {day: true, id: SECOND.id}, now), diverted.id)
	assert.deepStrictEqual(
		Option.map(boardingPass(diverted, all, now, [], {privateDetails: true}).connection, found => found.item.title),
		Option.some('Connection at risk')
	)
	assert.strictEqual(dayAt(SECOND, all, now, []).hero.value, 'Unknown')
	assert.isTrue(Option.exists(nextBoardOf(all, now), found => found.hero.value === 'Unknown'))
	assert.isFalse(
		Array.some(alertsOf(SECOND, now, {flights: all, travel: []}), alert => alert.category === 'connection')
	)
})
