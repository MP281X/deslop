import {assert, it} from '@effect/vitest'

import {Array, DateTime, Effect, Option, Schema, Struct, pipe} from 'effect'

import {TestClock} from 'effect/testing'

import {flightDisappeared} from './contract.ts'

import {boardOf, comingOf, openedFlight, pastOf} from '#connections/shared.ts'
import {FlightId, Flight, Place} from '#flights/contract.ts'
import type {FlightTracking} from '#flights/contract.ts'
import {nextGateExpiry} from '#flights/shared.ts'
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

it('keeps a connection in the coming flights across a date, from the whole day', () => {
	const overnight = flight('33333333', '1', NEWARK, STANSTED, DateTime.makeUnsafe('2026-11-22T23:00:00Z'), at('06:00'))
	const onward = flight('44444444', '2', STANSTED, DUBLIN, at('07:30'), at('08:59'))
	function numbers(now: DateTime.Utc) {
		return Array.map(comingOf([overnight, onward], now), Struct.get('number'))
	}
	assert.deepStrictEqual(numbers(at('05:00')), ['1', '2'])
	// An hour after landing the flight in leaves the list; the flight after it stays.
	assert.deepStrictEqual(numbers(at('07:01')), ['2'])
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

it('gives an interleaved connection one feeder on the pass and day', () => {
	const all = [
		flight('44444444', '207', STANSTED, BERGAMO, at('19:00'), at('22:00')),
		SECOND,
		flight('33333333', '205', NEWARK, DUBLIN, at('10:00'), at('16:00')),
		FIRST
	]
	const afterLanding = at('11:05')
	assert.strictEqual(openedFlight(all, {day: true, id: FIRST.id}, afterLanding), SECOND.id)
	assert.deepStrictEqual(
		Option.flatMap(boardingPass(FIRST, all, afterLanding, {privateDetails: true}).connection, found => found.target),
		Option.some(SECOND.id)
	)
})

it.effect(
	'drops an expired gate at the airport on both halves of the board and on the pass',
	Effect.fnUntraced(function* () {
		const gate = edit(FIRST_AT_GATE, {live: tracking({checkedAt: at('08:14'), departureGate: Option.some('E38')})})
		const all = [gate, SECOND]
		yield* TestClock.setTime(DateTime.toEpochMillis(at('08:26')))
		const boundary = yield* DateTime.now
		assert.deepStrictEqual(nextGateExpiry(all, boundary), Option.some(DateTime.addDuration(boundary, '1 millis')))
		yield* TestClock.adjust('1 millis')
		const expired = yield* DateTime.now
		assert.deepStrictEqual(nextGateExpiry(all, expired), Option.none())
		assert.isFalse(Array.some(alertsOf(gate, expired, {flights: all}), alert => alert.category === 'gate'))
		assert.strictEqual(
			pipe(
				Array.findFirst(boardingPass(gate, all, expired, {privateDetails: true}).facts, fact => fact.label === 'Gate'),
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
			Option.map(boardingPass(flying, [flying], now, {privateDetails: true}).status, found => found.text),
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
	assert.strictEqual(openedFlight(connected, {day: true, id: overdue.id}, now), onward.id)
	assert.deepStrictEqual(
		Option.map(boardingPass(overdue, connected, now, {privateDetails: true}).status, found => found.text),
		Option.some('Updated 01:44')
	)
	assert.deepStrictEqual(pastOf(connected, now), [])

	const recent = edit(overdue, {live: tracking({checkedAt: at('04:16'), state: 'airborne'})})
	assert.strictEqual(Option.getOrUndefined(boardOf([recent, onward], at('04:25')))?.id, recent.id)

	const lateReport = edit(overdue, {live: tracking({checkedAt: at('04:22'), state: 'airborne'})})
	assert.strictEqual(Option.getOrUndefined(boardOf([lateReport, onward], at('04:54')))?.id, lateReport.id)
	assert.strictEqual(Option.getOrUndefined(boardOf([lateReport, onward], at('04:55')))?.id, onward.id)
	assert.deepStrictEqual(
		Option.map(
			boardingPass(lateReport, [lateReport, onward], at('04:55'), {privateDetails: true}).status,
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
		Option.map(boardingPass(diverted, all, now, {privateDetails: true}).connection, found => found.item.title),
		Option.some('Connection at risk')
	)
	assert.isFalse(Array.some(alertsOf(SECOND, now, {flights: all}), alert => alert.category === 'connection'))
})
