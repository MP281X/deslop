import {assert, it} from '@effect/vitest'

import {Array, DateTime, Effect, Option, Schema, Struct} from 'effect'

import {TestClock} from 'effect/testing'

import {inZone} from '@deslop/components/format'

import {flightDisappeared} from './contract.ts'

import {boardOf, comingOf, openedDay, pastOf} from '#connections/shared.ts'
import {FlightId, Flight, FlightTracking, Place, Traveller} from '#flights/contract.ts'
import {nextGateExpiry} from '#flights/shared.ts'
import {itinerary} from '#itinerary/screen.ts'
import {changeWords} from '#itinerary/shared.ts'
import {tripDetail} from '#pass/screen.ts'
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

it('opens every Live Activity link on the same travel day', () => {
	assert.deepStrictEqual(
		[openedDay(DAY, FIRST.id), openedDay(DAY, SECOND.id)],
		[Option.some(FIRST.id), Option.some(FIRST.id)]
	)
	// The board moves to the connection at landing, not an hour after it.
	assert.deepStrictEqual(
		Array.map([at('10:00'), at('11:05')], now => Option.map(boardOf(DAY, now), Struct.get('number'))),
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
	return Option.some(
		FlightTracking.make({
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
			takeoffActual: Option.none(),
			...fields
		})
	)
}

const PASSENGER = Traveller.make({
	boardingGroup: Option.some('3'),
	boardingPass: true,
	coach: Option.none(),
	confirmation: Option.none<string>(),
	name: Option.none<string>(),
	seat: Option.some('14C'),
	status: 'confirmed' as const,
	ticket: Option.none<string>()
})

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
	assert.deepStrictEqual(openedDay(all, SECOND.id), Option.some(FIRST.id))
	const day = Array.findFirst(itinerary(all, at('11:05'), []).sections, item => item.id === FIRST.id)
	assert.deepStrictEqual(Array.map(Option.getOrThrow(day).legs, Struct.get('id')), [FIRST.id, SECOND.id])
})

it.effect(
	'separates the last reported gate from the live gate after expiry',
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
		const list = itinerary(all, expired, [])
		const leg = list.sections[0]?.legs[0]
		assert.deepStrictEqual(
			leg?.gate,
			Option.some({changed: false, label: 'Gate', previous: Option.none(), value: 'E38'})
		)
		assert.strictEqual(
			Option.getOrUndefined(list.notice),
			`Live updates overdue. ${leg?.number} last checked ${inZone(at('08:14'), 'day')} at ${inZone(at('08:14'), 'minute')}.`
		)
		assert.strictEqual(leg?.state.text, '')
		assert.deepStrictEqual(list.sections[0]?.badge, Option.none())
	})
)

it.effect(
	'does not put a known-airborne leg in Past when its estimate or the local day has passed',
	Effect.fnUntraced(function* () {
		const flying = edit(FIRST, {live: tracking({state: 'airborne'})})
		yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe('2026-11-24T00:01:00+01:00')))
		const now = yield* DateTime.now
		assert.deepStrictEqual(pastOf([flying], now), [])
		assert.deepStrictEqual(openedDay([flying, SECOND], FIRST.id), Option.some(FIRST.id))
		assert.deepStrictEqual(itinerary([flying], now, []).upcoming[0]?.legs[0]?.state, {state: 'progress', text: ''})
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
	assert.deepStrictEqual(openedDay(connected, onward.id), Option.some(overdue.id))
	assert.deepStrictEqual(itinerary([overdue], now, []).upcoming[0]?.legs[0]?.state, {state: 'progress', text: ''})
	assert.deepStrictEqual(pastOf(connected, now), [])

	const recent = edit(overdue, {live: tracking({checkedAt: at('04:16'), state: 'airborne'})})
	assert.strictEqual(Option.getOrUndefined(boardOf([recent, onward], at('04:25')))?.id, recent.id)

	const lateReport = edit(overdue, {live: tracking({checkedAt: at('04:22'), state: 'airborne'})})
	assert.strictEqual(Option.getOrUndefined(boardOf([lateReport, onward], at('04:54')))?.id, lateReport.id)
	assert.strictEqual(Option.getOrUndefined(boardOf([lateReport, onward], at('04:55')))?.id, onward.id)
	assert.deepStrictEqual(itinerary([lateReport], at('04:55'), []).upcoming[0]?.legs[0]?.state, {
		state: 'progress',
		text: ''
	})
})

it('calls a change between trains tight only under ten minutes, and one onto a flight under half an hour', () => {
	function ride(id: string, departs: string, arrives: string) {
		return edit(flight(id, '9611', BERGAMO, BERGAMO, at(departs), at(arrives)), {mode: 'train'})
	}
	const inbound = ride('55555555', '08:00', '09:00')
	function tight(onward: Flight) {
		return changeWords(inbound, onward).tight
	}
	assert.deepStrictEqual(
		[
			tight(ride('66666666', '09:26', '10:00')),
			tight(ride('66666666', '09:10', '10:00')),
			changeWords(inbound, ride('66666666', '09:08', '10:00')),
			tight(edit(ride('66666666', '09:26', '10:00'), {mode: 'flight'}))
		],
		[false, false, {label: '8\u00a0min to change', tight: true, was: Option.none()}, true]
	)
})

it('keeps the onward flight but stops quoting a change time after the inbound diverts', () => {
	const diverted = edit(FIRST, {live: tracking({state: 'diverted'})})
	const all = [diverted, SECOND]
	const now = at('10:00')
	assert.deepStrictEqual(openedDay(all, SECOND.id), Option.some(diverted.id))
	assert.deepStrictEqual(
		itinerary(all, now, []).upcoming[0]?.legs[0]?.onward,
		Option.some({instruction: 'Connection at risk', tight: true, wait: ''})
	)
	assert.isFalse(Array.some(alertsOf(SECOND, now, {flights: all}), alert => alert.category === 'connection'))
})

it('lays a flight on its clock: boarding at its gate, the departure beside its seat, then the arrival, the rest as details', () => {
	const day = Option.getOrThrow(Array.head(itinerary([FIRST_AT_GATE], at('07:00'), []).sections))
	const pass = tripDetail(day, at('07:00'))
	const leg = pass.entries[0]?.leg
	assert.deepStrictEqual(
		[leg?.boarding, leg?.departs, leg?.arrives, leg?.seat, Option.getOrUndefined(leg?.gate ?? Option.none())?.value],
		[Option.some('09:30'), '10:00', '11:00', Option.some('14C'), 'E38']
	)
	assert.deepStrictEqual(Array.map(pass.details, Struct.get('label')), ['Terminal', 'Group', 'Aircraft'])
})

it('shows a cancelled onward leg without a change time', () => {
	const cancelled = edit(SECOND, {live: tracking({state: 'cancelled'})})
	const day = itinerary([FIRST, cancelled], at('08:00'), []).upcoming[0]
	assert.deepStrictEqual(day?.legs[0]?.onward, Option.none())
	assert.deepStrictEqual(day?.legs[1]?.state, {state: 'error', text: 'Cancelled'})
})

// Each row as the list draws it under its day: its times and the line under its route, and how many legs are still to come.
function rows(now: DateTime.Utc) {
	const list = itinerary([FIRST_AT_GATE, SECOND], now, [])
	return {
		coming: list.coming,
		rows: Array.flatMap(list.sections, section =>
			Array.map(
				section.legs,
				leg =>
					`${section.title}: ${leg.number} ${leg.from} → ${leg.to} ${leg.departs} ${Option.getOrUndefined(leg.gate)?.value ?? '—'}`
			)
		)
	}
}

it('gives each row its joined number over its ends, its local departure and, until it arrives, its gate, and counts only the legs to come', () => {
	assert.deepStrictEqual(rows(at('07:00')), {
		coming: 2,
		rows: ['Today: FR1234 Milan Bergamo → London Stansted 10:00 E38', 'Today: FR206 London Stansted → Dublin 18:00 —']
	})
	assert.deepStrictEqual(rows(at('12:30')), {
		coming: 1,
		rows: ['Today: FR1234 Milan Bergamo → London Stansted 10:00 —', 'Today: FR206 London Stansted → Dublin 18:00 —']
	})
})
