import {assert, it} from '@effect/vitest'

import {Array, DateTime, Effect, Option, Schema, Struct, pipe} from 'effect'

import {TestClock} from 'effect/testing'

import {inZone} from '@deslop/components/format'

import {comingOf, pastOf} from '#connections/shared.ts'
import {tripOf} from '#home/screen.ts'
import {legsOf} from '#itinerary/mcp.ts'
import {itinerary, nextRide} from '#itinerary/screen.ts'
import {changeWords} from '#itinerary/shared.ts'
import {alertsOf} from '#push/policy.ts'
import {RideId, Ride, RideTracking, Place, Reservation} from '#rides/contract.ts'
import {nextGateExpiry} from '#rides/shared.ts'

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

function ride(id: string, number: string, from: Place, to: Place, departs: DateTime.Utc, arrives: DateTime.Utc) {
	return Ride.make({
		airline: 'Ryanair',
		airlineCode: 'FR',
		arrives,
		boardingAt: Option.none(),
		departs,
		from,
		id: RideId.make(`${id}-0d0a-4a5e-9d8f-5b2a1c3d4e5f`),
		live: Option.none(),
		mode: 'flight',
		number,
		reservation: Reservation.make({boardingPass: false, status: 'confirmed'}),
		to
	})
}

function edit(base: Ride, changes: Partial<Ride>) {
	return Ride.make({...Struct.pick(base, Struct.keys(Ride.fields)), ...changes})
}

// FR 1234 Bergamo → Stansted 09:00–11:00, then FR 206 Stansted → Dublin 18:00–20:00.
const FIRST = ride('11111111', '1234', BERGAMO, STANSTED, at('09:00'), at('11:00'))
const SECOND = ride('22222222', '206', STANSTED, DUBLIN, at('18:00'), at('20:00'))
const DAY = [FIRST, SECOND]

// The travel day a train opens, by its first.
function dayOf(all: readonly Ride[], id: RideId) {
	return Option.map(itinerary(all, at('08:00'), {target: Option.some(id)}).selected, Struct.get('id'))
}

it('opens every Live Activity link on the same travel day', () => {
	assert.deepStrictEqual([dayOf(DAY, FIRST.id), dayOf(DAY, SECOND.id)], [Option.some(FIRST.id), Option.some(FIRST.id)])
})

it('keeps a connection in the coming flights across a date, from the whole day', () => {
	const overnight = ride('33333333', '1', NEWARK, STANSTED, DateTime.makeUnsafe('2026-11-22T23:00:00Z'), at('06:00'))
	const onward = ride('44444444', '2', STANSTED, DUBLIN, at('07:30'), at('08:59'))
	function numbers(now: DateTime.Utc) {
		return Array.map(comingOf([overnight, onward], now), Struct.get('number'))
	}
	assert.deepStrictEqual(numbers(at('05:00')), ['1', '2'])
	// An hour after landing the ride in leaves the list; the ride after it stays.
	assert.deepStrictEqual(numbers(at('07:01')), ['2'])
})

function tracking(fields: Partial<RideTracking>) {
	return Option.some(
		RideTracking.make({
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
			...fields
		})
	)
}

// The day with what the gates and seats say.
const FIRST_AT_GATE = edit(FIRST, {
	boardingAt: Option.some(at('08:30')),
	live: tracking({departureGate: Option.some('E38'), departureTerminal: Option.some('3')}),
	reservation: Reservation.make({
		boardingGroup: Option.some('3'),
		boardingPass: true,
		seat: Option.some('14C'),
		status: 'confirmed'
	})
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
		assert.isFalse(Array.some(alertsOf(gate, expired, {rides: all}), alert => alert.category === 'gate'))
		const list = itinerary(all, expired)
		const leg = list.days[0]?.legs[0]
		assert.deepStrictEqual(leg?.gate, Option.none())
		assert.deepStrictEqual(leg?.seen, Option.some({at: '09:14', label: 'Gate', value: 'E38'}))
		assert.strictEqual(Option.getOrUndefined(list.notice), `No updates since ${inZone(at('08:14'), 'minute')}`)
		assert.strictEqual(leg?.state.text, '')
	})
)

it.effect(
	'does not put a known-airborne leg in Past when its estimate or the local day has passed',
	Effect.fnUntraced(function* () {
		const flying = edit(FIRST, {live: tracking({state: 'airborne'})})
		yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe('2026-11-24T00:01:00+01:00')))
		const now = yield* DateTime.now
		assert.deepStrictEqual(pastOf([flying], now), [])
		assert.deepStrictEqual(dayOf([flying, SECOND], FIRST.id), Option.some(FIRST.id))
		assert.deepStrictEqual(itinerary([flying], now).days[0]?.legs[0]?.state, {state: 'progress', text: ''})
		assert.deepStrictEqual(pastOf([FIRST], now), [[FIRST]])
		const arrived = edit(flying, {live: tracking({arrivalActual: Option.some(at('22:30')), state: 'landed'})})
		assert.deepStrictEqual(pastOf([arrived], now), [])
		yield* TestClock.adjust('30 minutes')
		assert.deepStrictEqual(pastOf([arrived], yield* DateTime.now), [[arrived]])
	})
)

it('keeps a day whose airborne report expired whole and off the past, without assuming a landing', () => {
	const overdue = edit(ride('33333333', '205', BERGAMO, STANSTED, at('00:10'), at('02:19')), {
		live: tracking({checkedAt: at('00:44'), state: 'airborne'})
	})
	const connected = [overdue, ride('44444444', '207', STANSTED, DUBLIN, at('06:24'), at('12:45'))]
	const now = at('05:12')
	assert.deepStrictEqual(dayOf(connected, connected[1]?.id ?? overdue.id), Option.some(overdue.id))
	assert.deepStrictEqual(itinerary([overdue], now).days[0]?.legs[0]?.state, {state: 'progress', text: ''})
	assert.deepStrictEqual(pastOf(connected, now), [])
	// With only a cancelled train after it, nothing of that day leads or counts any more.
	const stranded = [
		overdue,
		edit(ride('44444444', '207', STANSTED, DUBLIN, at('04:24'), at('05:00')), {live: tracking({state: 'cancelled'})}),
		ride('66666666', '209', BERGAMO, STANSTED, at('23:10'), at('23:55'))
	]
	const board = itinerary(stranded, now)
	assert.deepStrictEqual(Option.map(board.next, Struct.get('id')), Option.map(Array.last(stranded), Struct.get('id')))
	assert.deepStrictEqual(board.notice, Option.none())
	assert.lengthOf(legsOf(stranded, now), 1)
})

it('calls a change between trains tight only under ten minutes, and one onto a flight under half an hour', () => {
	function train(id: string, departs: string, arrives: string) {
		return edit(ride(id, '9611', BERGAMO, BERGAMO, at(departs), at(arrives)), {mode: 'train'})
	}
	const inbound = train('55555555', '08:00', '09:00')
	function tight(onward: Ride) {
		return changeWords(inbound, onward).tight
	}
	assert.deepStrictEqual(
		[
			tight(train('66666666', '09:26', '10:00')),
			tight(train('66666666', '09:10', '10:00')),
			changeWords(inbound, train('66666666', '09:08', '10:00')),
			tight(edit(train('66666666', '09:26', '10:00'), {mode: 'flight'}))
		],
		[false, false, {label: '8\u00a0min to change', tight: true, was: Option.none()}, true]
	)
})

it('keeps the onward flight but stops quoting a change time after the inbound diverts', () => {
	const diverted = edit(FIRST, {live: tracking({state: 'diverted'})})
	const all = [diverted, SECOND]
	const now = at('10:00')
	assert.deepStrictEqual(dayOf(all, SECOND.id), Option.some(diverted.id))
	assert.deepStrictEqual(
		itinerary(all, now).days[0]?.legs[0]?.onward,
		Option.some({number: 'FR 206', state: 'broken', text: 'Connection at risk'})
	)
	assert.isFalse(Array.some(alertsOf(SECOND, now, {rides: all}), alert => alert.category === 'connection'))
})

it('keeps the platform of a train that drops the stop until it leaves, never its arrival, and goes on to the next ride', () => {
	function heard(time: string, fields: Partial<RideTracking> = {}) {
		return edit(FIRST, {
			live: tracking({
				arrivalEstimated: Option.some(at('11:20')),
				checkedAt: at(time),
				departureEstimated: Option.some(at('09:20')),
				departureGate: Option.some('7'),
				state: 'diverted',
				...fields
			}),
			mode: 'train'
		})
	}
	function told(dropped: Ride, time: string) {
		const all = [dropped, SECOND]
		return {
			alerts: Array.map(alertsOf(dropped, at(time), {rides: all}), Struct.get('title')),
			changes: legsOf(all, at(time))[0]?.changes,
			gate: Option.map(itinerary(all, at(time)).days[0]?.legs[0]?.gate ?? Option.none(), Struct.get('value'))
		}
	}
	const waiting = {
		alerts: ['FR 1234 is diverted', 'FR 1234 · Platform 7', 'FR 1234 is 20\u00a0min late'],
		changes: ['Diverted', 'Leaves 20\u00a0min late'],
		gate: Option.some('7')
	}
	assert.deepStrictEqual(told(heard('08:30'), '08:32'), waiting)
	// Its time passed and nobody saw it leave.
	assert.deepStrictEqual(told(heard('09:22'), '09:23'), waiting)
	assert.deepStrictEqual(told(heard('09:22', {departureActual: Option.some(at('09:01'))}), '09:23'), {
		alerts: ['FR 1234 is diverted'],
		changes: ['Diverted'],
		gate: Option.none()
	})
	// Another ride that leaves meanwhile does not take its place while it can be boarded.
	const other = ride('33333333', '208', BERGAMO, DUBLIN, at('10:30'), at('12:30'))
	assert.deepStrictEqual(
		Array.map([heard('08:30'), heard('09:22', {departureActual: Option.some(at('09:20'))})], dropped =>
			nextRide(itinerary([dropped, other], at('09:23')))
		),
		[Option.some(FIRST.id), Option.some(other.id)]
	)
	assert.deepStrictEqual(
		Array.map(['11:19', '11:20'], time => nextRide(itinerary([heard('08:30'), SECOND], at(time)))),
		[Option.some(FIRST.id), Option.some(SECOND.id)]
	)
})

it('lays a flight on its clock: boarding at its gate, the departure beside its seat, then the arrival, the rest as details', () => {
	const day = Option.getOrThrow(Array.head(itinerary([FIRST_AT_GATE], at('07:00')).days))
	const leg = tripOf(day, at('07:00')).legs[0]
	assert.deepStrictEqual(
		[leg.departs.value, leg.arrives.value, leg.places, Option.map(leg.post, Struct.get('value'))],
		['10:00', '11:00', 'Boards 09:30, Terminal 3, Group 3', Option.some('E38')]
	)
})

it('breaks the journey at a cancelled onward leg, never leaving the first one looking healthy', () => {
	const cancelled = edit(SECOND, {live: tracking({state: 'cancelled'})})
	const day = itinerary([FIRST, cancelled], at('08:00')).days[0]
	assert.deepStrictEqual(
		day?.legs[0]?.onward,
		Option.some({number: 'FR 206', state: 'broken', text: 'Connection cancelled'})
	)
	assert.deepStrictEqual(day?.legs[1]?.state, {state: 'error', text: 'Cancelled'})
})

it('keeps the change when a later ride of the same day was cancelled while the first was under way', () => {
	const cancelled = edit(ride('33333333', '1236', BERGAMO, STANSTED, at('10:00'), at('12:00')), {
		live: tracking({state: 'cancelled'})
	})
	assert.deepStrictEqual(
		Array.map(itinerary([FIRST, cancelled, SECOND], at('08:00')).days, day =>
			Array.map(day.legs, Struct.get('number'))
		),
		[['FR 1234', 'FR 206'], ['FR 1236']]
	)
})

it('stops trusting a report that still says flying long after the landing', () => {
	const stuck = edit(FIRST, {
		live: tracking({checkedAt: at('15:00'), departureGate: Option.some('E38'), state: 'airborne'})
	})
	assert.isTrue(Option.isSome(nextGateExpiry([stuck], at('15:00'))))
})

// Each row as the list draws it under its day: its times and the line under its route, and how many legs are still to come.
function rows(now: DateTime.Utc) {
	const list = itinerary([FIRST_AT_GATE, SECOND], now)
	return {
		coming: pipe(
			list.days,
			Array.flatMap(Struct.get('legs')),
			Array.countBy(leg => !leg.past)
		),
		rows: Array.flatMap(list.days, day =>
			Array.map(
				day.legs,
				leg => `${leg.number} ${leg.from} → ${leg.to} ${leg.departs} ${Option.getOrUndefined(leg.gate)?.value ?? '—'}`
			)
		)
	}
}

it('gives each row its joined number over its ends, its local departure and, until it arrives, its gate, and counts only the legs to come', () => {
	assert.deepStrictEqual(rows(at('07:00')), {
		coming: 2,
		rows: ['FR 1234 Milan Bergamo → London Stansted 10:00 E38', 'FR 206 London Stansted → Dublin 18:00 —']
	})
	assert.deepStrictEqual(rows(at('12:30')), {
		coming: 1,
		rows: ['FR 1234 Milan Bergamo → London Stansted 10:00 —', 'FR 206 London Stansted → Dublin 18:00 —']
	})
})
