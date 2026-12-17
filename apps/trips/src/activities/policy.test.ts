import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Option, Schema, Struct, pipe} from 'effect'

import {ActivityPropsJson} from './contract.ts'
import {activeWindow} from './policy.ts'
import {projection, alertText} from './projection.ts'

import {flightIndex} from '#connections/shared.ts'
import {FlightId, Flight, FlightTracking, Place, Traveller} from '#flights/contract.ts'
import {stepOf} from '#journey/shared.ts'
import type {Journey} from '#journey/shared.ts'

// Monday 23 November: FR 1234 Bergamo → Stansted at 10:30 (09:30Z), 50 min late; FR 206 Stansted → Dublin at 13:40.
const BERGAMO = Schema.decodeSync(Place)({city: 'Bergamo', code: 'BGY', name: 'Milan Bergamo', timeZone: 'Europe/Rome'})
const STANSTED = Schema.decodeSync(Place)({
	city: 'London',
	code: 'STN',
	name: 'London Stansted',
	timeZone: 'Europe/London'
})
const DUBLIN = Schema.decodeSync(Place)({city: 'Dublin', code: 'DUB', name: 'Dublin', timeZone: 'Europe/Dublin'})

function at(time: string) {
	return DateTime.makeUnsafe(`2026-11-23T${time}:00Z`)
}

type Booked = {arrives: DateTime.Utc; departs: DateTime.Utc; from: Place; id: FlightId; number: string; to: Place}

// A Ryanair flight as booked, with `extra` fields from its pass, as a plain record to spread.
function flight(booked: Booked, extra: Partial<Flight> = {}) {
	return Struct.pick(
		Flight.make({
			airline: 'Ryanair',
			airlineCode: 'FR',
			boardingAt: Option.none(),
			live: Option.none(),
			mode: 'flight',
			travellers: [],
			...booked,
			...extra
		}),
		Struct.keys(Flight.fields)
	)
}

// One traveller still booked under the day's reservation.
function traveller(name: string, seat: string) {
	return Traveller.make({
		boardingGroup: Option.none(),
		boardingPass: true,
		coach: Option.none(),
		confirmation: Option.some('RYR123'),
		name: Option.some(name),
		seat: Option.some(seat),
		status: 'confirmed' as const,
		ticket: Option.none()
	})
}

function live(fields: Partial<typeof FlightTracking.Encoded>) {
	return Option.some(Schema.decodeSync(FlightTracking)({checkedAt: 0, state: 'scheduled', ...fields}))
}

const FIRST = flight(
	{
		arrives: at('11:35'),
		departs: at('09:30'),
		from: BERGAMO,
		id: FlightId.make('11111111-0d0a-4a5e-9d8f-5b2a1c3d4e5f'),
		number: '1234',
		to: STANSTED
	},
	{
		boardingAt: Option.some(at('09:00')),
		travellers: [traveller('Matteo Rossi', '14C'), traveller('Anna Bianchi', '14D')]
	}
)
const SECOND = flight({
	arrives: at('15:00'),
	departs: at('13:40'),
	from: STANSTED,
	id: FlightId.make('22222222-0d0a-4a5e-9d8f-5b2a1c3d4e5f'),
	number: '206',
	to: DUBLIN
})

// The first flight as FlightAware tells it at each moment of the day.
function day(first: Option.Option<FlightTracking>, second = SECOND.live) {
	return Array.make(Flight.make({...FIRST, live: first}), Flight.make({...SECOND, live: second}))
}

function fresh(now: DateTime.Utc, fields: Partial<typeof FlightTracking.Encoded>) {
	return live({...fields, checkedAt: DateTime.toEpochMillis(DateTime.subtractDuration(now, Duration.minutes(1)))})
}

const LATE = {departureEstimated: DateTime.toEpochMillis(at('10:20'))}
const LANDS = {arrivalEstimated: DateTime.toEpochMillis(at('12:25'))}

it('groups flights that leave from where the one before lands into one day', () => {
	const later = Flight.make({
		...SECOND,
		arrives: DateTime.addDuration(at('23:59'), Duration.hours(3)),
		departs: DateTime.addDuration(at('23:59'), Duration.hours(2)),
		id: FlightId.make('33333333-0d0a-4a5e-9d8f-5b2a1c3d4e5f')
	})
	assert.deepStrictEqual(
		Array.map(flightIndex([Flight.make(SECOND), Flight.make(FIRST), later]).journeys, journey =>
			Array.map(journey, Struct.get('number'))
		),
		[['1234', '206'], ['206']]
	)
	// Once every booking on the first flight is cancelled, the second is reached from home and starts a day of its own.
	const cancelled = Flight.make({
		...FIRST,
		travellers: Array.map(FIRST.travellers, held => Traveller.make(Struct.assign(held, {status: 'cancelled' as const})))
	})
	assert.deepStrictEqual(
		Array.map(flightIndex([cancelled, Flight.make(SECOND)]).journeys, journey =>
			Array.map(journey, Struct.get('number'))
		),
		[['1234'], ['206']]
	)
})

it('keeps the day on one activity across the landing, cut only while in the air when the day outlasts ActivityKit', () => {
	// FlightAware keeps the time it left once it left, so the cut stays put.
	const airborne = live({...LATE, ...LANDS, departureActual: DateTime.toEpochMillis(at('10:22')), state: 'airborne'})
	const landed = live({
		...LATE,
		...LANDS,
		arrivalActual: DateTime.toEpochMillis(at('12:25')),
		departureActual: DateTime.toEpochMillis(at('10:22')),
		state: 'arrived'
	})
	assert.deepStrictEqual(
		Array.map(
			[
				activeWindow(day(Option.none()), at('06:29')),
				activeWindow(day(live(LATE)), at('06:30')),
				activeWindow(day(airborne), at('12:20')),
				activeWindow(day(landed), at('12:30'))
			],
			found =>
				Option.map(found, window => [window.leg, DateTime.formatIso(window.start), DateTime.formatIso(window.end)])
		),
		[
			Option.none(),
			Option.some(['departure', '2026-11-23T06:30:00.000Z', '2026-11-23T11:05:00.000Z']),
			Option.some(['arrival', '2026-11-23T11:07:00.000Z', '2026-11-23T15:15:00.000Z']),
			Option.some(['arrival', '2026-11-23T11:07:00.000Z', '2026-11-23T15:15:00.000Z'])
		]
	)
	// A single flight's day fits one activity: from three hours before departure to a quarter of an hour after landing.
	assert.deepStrictEqual(
		Option.map(activeWindow([FIRST], at('09:00')), window => [
			window.leg,
			DateTime.formatIso(window.start),
			DateTime.formatIso(window.end)
		]),
		Option.some(['departure', '2026-11-23T06:30:00.000Z', '2026-11-23T11:50:00.000Z'])
	)
})

it('keeps an activity on screen through a long connection, handing over at a moment both activities cover', () => {
	// 09:00–11:00 to Stansted, then 18:00–20:00 to Dublin: the day runs 06:00–20:15, longer than one activity.
	const long = Array.make(
		Flight.make({...FIRST, arrives: at('11:00'), boardingAt: Option.none(), departs: at('09:00')}),
		Flight.make({...SECOND, arrives: at('20:00'), departs: at('18:00')})
	)
	const windows = Array.map(['06:00', '09:45', '11:00', '13:00', '13:07', '13:08', '20:14'], time =>
		Option.map(activeWindow(long, at(time)), window => [
			window.leg,
			DateTime.formatIso(window.start),
			DateTime.formatIso(window.end)
		])
	)
	const first = Option.some(['departure', '2026-11-23T06:00:00.000Z', '2026-11-23T13:07:30.000Z'])
	const second = Option.some(['arrival', '2026-11-23T13:07:30.000Z', '2026-11-23T20:15:00.000Z'])
	assert.deepStrictEqual(windows, [first, first, first, first, first, second, second])
	// Every minute of the day has an activity.
	assert.isTrue(
		Array.every(Array.range(0, 14 * 60 + 14), minute =>
			Option.isSome(activeWindow(long, DateTime.addDuration(at('06:00'), Duration.minutes(minute))))
		)
	)
})

function phaseAt(journey: Journey, now: DateTime.Utc) {
	const current = stepOf(journey, now)
	return [current.flight.number, current.phase]
}

it('trusts FlightAware over the clock: flying past its estimate, and on the ground until takeoff', () => {
	const flying = fresh(at('11:40'), {
		departureActual: DateTime.toEpochMillis(at('09:35')),
		state: 'airborne',
		takeoffActual: DateTime.toEpochMillis(at('09:50'))
	})
	const pushedBack = fresh(at('09:40'), {departureActual: DateTime.toEpochMillis(at('09:35')), state: 'departed'})
	const notLeft = fresh(at('11:40'), {})
	assert.deepStrictEqual(
		[
			phaseAt(day(flying), at('11:40')),
			phaseAt(day(pushedBack), at('09:40')),
			phaseAt(day(notLeft), at('11:40')),
			// An expired flying report cannot say the plane landed.
			phaseAt(day(live({state: 'airborne', takeoffActual: DateTime.toEpochMillis(at('09:50'))})), at('11:40'))
		],
		[
			['1234', 'airborne'],
			['1234', 'taxiing'],
			['1234', 'boarding'],
			['1234', 'airborne']
		]
	)
})

it('waits for a late landing before moving the activity to the next service', () => {
	const now = at('11:40')
	const journey = day(fresh(now, {state: 'airborne'}))
	const props = projection(journey, stepOf(journey, now), now)
	assert.deepStrictEqual(props.held, Option.some(0))
	assert.deepStrictEqual(props.steps, [])
	assert.strictEqual(props.done.verb, 'Check arrival')
	const landed = day(fresh(now, {state: 'landed'}))
	const next = projection(landed, stepOf(landed, now), now)
	assert.deepStrictEqual(next.held, Option.none())
	assert.strictEqual(next.steps[0]?.leg, 1)
})

it('gives each leg its seats, its times on the clock and the wait at the stop it leaves from, so the island draws the line offline', () => {
	const now = at('08:50')
	const flights = day(fresh(now, {...LATE, ...LANDS}))
	const props = projection(flights, stepOf(flights, now), now)
	assert.deepStrictEqual(
		Array.map(props.legs, leg => [leg.seat, leg.layover, leg.departsAt, leg.arrivesAt]),
		[
			[Option.some('14C\u2009·\u200914D'), Option.none(), Option.some(at('10:20')), Option.some(at('12:25'))],
			[Option.none(), Option.some('1\u00a0h\u00a015\u00a0min'), Option.some(at('13:40')), Option.some(at('15:00'))]
		]
	)
})

it('covers every minute of a 28 hour day through repeated ActivityKit handovers', () => {
	const long = Array.make(Flight.make({...FIRST, arrives: DateTime.addDuration(at('09:30'), Duration.hours(25))}))
	assert.isTrue(
		Array.every(Array.range(0, 28 * 60 + 14), minute => {
			const now = DateTime.addDuration(at('06:30'), Duration.minutes(minute))
			return Option.exists(activeWindow(long, now), window =>
				pipe(window.start, DateTime.distance(window.end), Duration.isLessThanOrEqualTo(Duration.hours(7.5)))
			)
		})
	)
})

it('keeps the route through a handover and advances the same step indexes offline and on refresh', () => {
	const now = at('08:50')
	const flights = day(
		fresh(now, {departureGate: 'K42', previousGate: 'K21', ...LATE, ...LANDS}),
		fresh(now, {departureGate: 'D6'})
	)
	const start = projection(flights, stepOf(flights, now), now)
	assert.deepStrictEqual(
		Array.map(start.legs, leg => [leg.from, leg.to, leg.departsChanged, leg.arrivesChanged]),
		[
			['BGY', 'STN', Option.some(true), Option.some(true)],
			['STN', 'DUB', Option.none(), Option.none()]
		]
	)
	assert.deepStrictEqual(
		Array.map(start.steps, step => [step.leg, step.post, step.detailWarn]),
		[
			[0, Option.some('K42'), true],
			[0, Option.some('K42'), true],
			[0, Option.none(), false],
			[1, Option.some('D6'), false],
			[1, Option.none(), false]
		]
	)
	const later = at('12:30')
	const connected = day(live({state: 'arrived', ...LANDS}), fresh(later, {departureGate: 'D7', previousGate: 'D6'}))
	const refreshed = projection(connected, stepOf(connected, later), later)
	assert.deepStrictEqual(
		Array.map(refreshed.legs, leg => [leg.from, leg.to]),
		[
			['BGY', 'STN'],
			['STN', 'DUB']
		]
	)
	assert.deepStrictEqual(
		Array.map(refreshed.steps, step => [step.leg, step.post, step.detailWarn]),
		[
			[1, Option.some('D7'), true],
			[1, Option.none(), false]
		]
	)
})

it('only marks different displayed values and drops a stale boarding point', () => {
	const now = at('08:50')
	const flights = day(
		fresh(now, {
			departureEstimated: DateTime.toEpochMillis(at('09:30')) + 5000,
			departureGate: 'K42',
			previousGate: 'K42'
		})
	)
	const props = projection(flights, stepOf(flights, now), now)
	assert.deepStrictEqual(props.legs[0]?.departsChanged, Option.none())
	assert.strictEqual(props.steps[0]?.detailWarn, false)
	const later = at('09:10')
	const stale = projection(flights, stepOf(flights, later), later)
	assert.deepStrictEqual(stale.steps[1]?.post, Option.none())
})

it('projects an escaped multi-leg ticket within APNs limits while retaining leg position', () => {
	const text = pipe('🚌"\\', Array.replicate(110), Array.join(''))
	const journey = Array.make(
		Flight.make(FIRST),
		...Array.map(Array.range(1, 8), hour =>
			Flight.make({
				...SECOND,
				airlineCode: text,
				arrives: DateTime.addDuration(at('11:40'), Duration.hours(hour)),
				departs: DateTime.addDuration(at('11:00'), Duration.hours(hour)),
				mode: 'bus',
				number: text
			})
		)
	)
	const now = at('16:10')
	const props = projection(journey, stepOf(journey, now), now)
	assert.strictEqual(props.legs.length, 9)
	assert.strictEqual(props.steps[0]?.leg, 5)
	assert.deepStrictEqual(props.legs[5]?.position, Option.some('6/9'))
	const channel = pipe('x', Array.replicate(128), Array.join(''))
	const body = {
		aps: {
			alert: alertText({body: text, title: text}),
			attributes: {startedAt: DateTime.toEpochMillis(now), url: `trips://day/${FIRST.id}`},
			'attributes-type': 'LiveActivityAttributes',
			'content-state': {channel, name: 'JourneyActivity', props: Schema.encodeSync(ActivityPropsJson)(props)},
			event: 'start',
			'input-push-channel': channel,
			'relevance-score': 100,
			'stale-date': DateTime.toEpochSeconds(now),
			timestamp: DateTime.toEpochSeconds(now)
		}
	}
	assert.isAtMost(new TextEncoder().encode(Schema.encodeSync(Schema.fromJsonString(Schema.Unknown))(body)).length, 4096)
})

it('puts a changed platform in compact view and carries the next scheduled bus without a live arrival claim', () => {
	const now = at('09:20')
	const journey = Array.make(
		Flight.make({...FIRST, live: fresh(now, {departureGate: '9', previousGate: '1A'}), mode: 'train'}),
		Flight.make({...SECOND, airline: 'FlixBus', airlineCode: 'FlixBus', mode: 'bus', number: 'N34'})
	)
	const props = projection(journey, stepOf(journey, now), now)
	assert.deepStrictEqual(props.steps[0]?.compact, Option.some('P9'))
	assert.strictEqual(props.steps[0]?.next, 'FlixBus N34 13:40 · 2\u00a0h\u00a005\u00a0min')
	assert.deepStrictEqual(props.legs[1]?.status, Option.some('Scheduled'))
	assert.strictEqual(props.done.verb, 'Scheduled arrival')
})
