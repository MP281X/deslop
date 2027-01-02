import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Equal, Option, Predicate, Schema, Struct, pipe} from 'effect'

import {Activity, ActivityPropsJson, ChannelId} from './contract.ts'
import {activeWindow, lapses, seenOf, urgencyOf} from './policy.ts'
import {projection, alertText} from './projection.ts'

import {journeysOf} from '#connections/shared.ts'
import {stepOf} from '#journey/shared.ts'
import type {Journey} from '#journey/shared.ts'
import {RideId, Ride, RideTracking, Place, Reservation} from '#rides/contract.ts'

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

type Booked = {arrives: DateTime.Utc; departs: DateTime.Utc; from: Place; id: RideId; number: string; to: Place}

// A Ryanair flight as booked, with `extra` fields from its pass, as a plain record to spread.
function ride(booked: Booked, extra: Partial<Ride> = {}) {
	return Struct.pick(
		Ride.make({
			airline: 'Ryanair',
			airlineCode: 'FR',
			boardingAt: Option.none(),
			live: Option.none(),
			mode: 'flight',
			reservation: Reservation.make({boardingPass: false, status: 'confirmed'}),
			...booked,
			...extra
		}),
		Struct.keys(Ride.fields)
	)
}

function live(fields: Partial<typeof RideTracking.Encoded>) {
	const stamp = fields.checkedAt ?? 0
	return Option.some(
		Schema.decodeSync(RideTracking)({
			checkedAt: stamp,
			...(Predicate.isNotUndefined(fields.departureGate) && {gateCheckedAt: stamp}),
			state: 'scheduled',
			statusCheckedAt: stamp,
			...fields
		})
	)
}

const FIRST = ride(
	{
		arrives: at('11:35'),
		departs: at('09:30'),
		from: BERGAMO,
		id: RideId.make('11111111-0d0a-4a5e-9d8f-5b2a1c3d4e5f'),
		number: '1234',
		to: STANSTED
	},
	{
		boardingAt: Option.some(at('09:00')),
		reservation: Reservation.make({
			boardingPass: true,
			confirmation: Option.some('RYR123'),
			seat: Option.some('14C'),
			status: 'confirmed'
		})
	}
)
const SECOND = ride({
	arrives: at('15:00'),
	departs: at('13:40'),
	from: STANSTED,
	id: RideId.make('22222222-0d0a-4a5e-9d8f-5b2a1c3d4e5f'),
	number: '206',
	to: DUBLIN
})

// The first flight as FlightAware tells it at each moment of the day.
function day(first: Option.Option<RideTracking>, second = SECOND.live) {
	return Array.make(Ride.make({...FIRST, live: first}), Ride.make({...SECOND, live: second}))
}

function fresh(now: DateTime.Utc, fields: Partial<typeof RideTracking.Encoded>) {
	return live({...fields, checkedAt: DateTime.toEpochMillis(DateTime.subtractDuration(now, Duration.minutes(1)))})
}

const LATE = {departureEstimated: DateTime.toEpochMillis(at('10:20'))}
const LANDS = {arrivalEstimated: DateTime.toEpochMillis(at('12:25'))}

it('groups flights that leave from where the one before lands into one day', () => {
	const later = Ride.make({
		...SECOND,
		arrives: DateTime.addDuration(at('23:59'), Duration.hours(3)),
		departs: DateTime.addDuration(at('23:59'), Duration.hours(2)),
		id: RideId.make('33333333-0d0a-4a5e-9d8f-5b2a1c3d4e5f')
	})
	assert.deepStrictEqual(
		Array.map(journeysOf([Ride.make(SECOND), Ride.make(FIRST), later]), journey =>
			Array.map(journey, Struct.get('number'))
		),
		[['1234', '206'], ['206']]
	)
	// Once the first ride is cancelled, the second is reached from home and starts a day of its own.
	const cancelled = Ride.make({
		...FIRST,
		reservation: Reservation.make(Struct.assign(FIRST.reservation, {status: 'cancelled' as const}))
	})
	assert.deepStrictEqual(
		Array.map(journeysOf([cancelled, Ride.make(SECOND)]), journey => Array.map(journey, Struct.get('number'))),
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
				activeWindow(day(Option.none()), at('06:29'), []),
				activeWindow(day(live(LATE)), at('06:30'), []),
				activeWindow(day(airborne), at('12:20'), []),
				activeWindow(day(landed), at('12:30'), [])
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
	// An estimate that moves back leaves the day on the second activity, unless it was closed.
	const second = Activity.make({
		bundle: 'app',
		channel: ChannelId.make('second'),
		endedAt: Option.none(),
		leg: 'arrival',
		props: Option.some(projection([FIRST], stepOf([FIRST], at('11:10')), at('11:10'))),
		rideId: FIRST.id,
		startedAt: at('11:10')
	})
	const closed = Activity.make(Struct.assign(second, {endedAt: Option.some(at('11:20'))}))
	assert.deepStrictEqual(
		Array.map([second, closed], activity =>
			Option.map(activeWindow([FIRST], at('11:30'), [activity]), Struct.get('leg'))
		),
		[Option.some('arrival'), Option.some('departure')]
	)
	// One that moves later again keeps it too, before the new cut.
	assert.deepStrictEqual(
		Option.map(activeWindow(day(Option.none()), at('10:00'), [second]), window => [
			window.leg,
			DateTime.formatIso(window.end)
		]),
		Option.some(['arrival', '2026-11-23T10:15:00.000Z'])
	)
	// A single ride's day fits one activity: from three hours before departure to a quarter of an hour after landing.
	assert.deepStrictEqual(
		Option.map(activeWindow([FIRST], at('09:00'), []), window => [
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
		Ride.make({...FIRST, arrives: at('11:00'), boardingAt: Option.none(), departs: at('09:00')}),
		Ride.make({...SECOND, arrives: at('20:00'), departs: at('18:00')})
	)
	const windows = Array.map(['06:00', '09:45', '11:00', '13:00', '13:07', '13:08', '20:14'], time =>
		Option.map(activeWindow(long, at(time), []), window => [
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
			Option.isSome(activeWindow(long, DateTime.addDuration(at('06:00'), Duration.minutes(minute)), []))
		)
	)
})

function phaseAt(journey: Journey, now: DateTime.Utc) {
	const current = stepOf(journey, now)
	return [current.ride.number, current.phase]
}

it('trusts FlightAware over the clock: flying past its estimate, and on the ground until takeoff', () => {
	const flying = fresh(at('11:40'), {departureActual: DateTime.toEpochMillis(at('09:35')), state: 'airborne'})
	const pushedBack = fresh(at('09:40'), {departureActual: DateTime.toEpochMillis(at('09:35')), state: 'departed'})
	const notLeft = fresh(at('11:40'), {})
	assert.deepStrictEqual(
		[
			phaseAt(day(flying), at('11:40')),
			phaseAt(day(pushedBack), at('09:40')),
			phaseAt(day(notLeft), at('11:40')),
			// An expired flying report cannot say the plane landed.
			phaseAt(day(live({state: 'airborne'})), at('11:40'))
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
	assert.strictEqual(props.legs[0]?.title, 'FR 1234')
	assert.strictEqual(props.done.verb, 'Check arrival')
	const landed = day(fresh(now, {state: 'landed'}))
	const next = projection(landed, stepOf(landed, now), now)
	assert.deepStrictEqual(next.held, Option.none())
	assert.deepStrictEqual(Array.map(next.legs, Struct.get('title')), ['FR 206'])
})

it('keeps the Island window open past +15 min while a ride is still moving past its arrival, and closes once it arrives or expires', () => {
	function train(seen: string, options: {readonly actual?: string; readonly state?: RideTracking['state']} = {}) {
		return Array.make(
			Ride.make({
				...FIRST,
				live: live({
					...(Predicate.isNotUndefined(options.actual) && {arrivalActual: DateTime.toEpochMillis(at(options.actual))}),
					checkedAt: DateTime.toEpochMillis(at(seen)),
					departureActual: DateTime.toEpochMillis(at('09:30')),
					state: options.state ?? 'departed'
				}),
				mode: 'train'
			})
		)
	}
	// Still moving 20 and 30 minutes past 11:35 ETA: window stays open with Check arrival.
	for (const time of ['11:50', '11:55', '12:05']) {
		assert.isTrue(Option.isSome(activeWindow(train(time), at(time), [])), time)
	}
	// Once the last 12:05 report expires at 12:12, the train is treated as arrived and the window closes.
	assert.isTrue(Option.isNone(activeWindow(train('12:05'), at('12:12'), [])))
	// An actual landing at 11:55 keeps the window for 15 minutes until 12:10, then closes.
	assert.isTrue(Option.isSome(activeWindow(train('11:55', {actual: '11:55', state: 'arrived'}), at('12:09'), [])))
	assert.isTrue(Option.isNone(activeWindow(train('11:55', {actual: '11:55', state: 'arrived'}), at('12:10'), [])))
	// An airborne flight keeps the Island open at +60 minutes past ETA.
	const airborne = Array.make(
		Ride.make({...FIRST, live: live({checkedAt: DateTime.toEpochMillis(at('11:00')), state: 'airborne'})})
	)
	assert.isTrue(Option.isSome(activeWindow(airborne, at('12:35'), [])))
})

function posts(props: ReturnType<typeof projection>) {
	return Array.map(props.legs, leg => [
		leg.title,
		Option.flatMap(leg.post, Struct.get('value')),
		Option.flatMap(leg.post, Struct.get('was'))
	])
}

it('keeps a flight still at its gate after its departure where it boards, and says so on the phone', () => {
	const now = at('09:40')
	const gate = {departureGate: 'D5'}
	const props = projection(day(fresh(now, gate)), stepOf(day(fresh(now, gate)), now), now)
	assert.deepStrictEqual(
		[props.held, props.phase, props.done.verb, props.legs[0]?.paces.going, posts(props)[0]],
		[Option.some(0), 'boarding', 'Check departure', 'warning', ['FR 1234', Option.some('D5'), Option.none()]]
	)
	// Nor does the arrival's hour land it.
	const later = projection(
		day(fresh(at('11:40'), gate)),
		stepOf(day(fresh(at('11:40'), gate)), at('11:40')),
		at('11:40')
	)
	assert.deepStrictEqual([later.held, later.done.verb], [Option.some(0), 'Check departure'])
	// A report from before the departure cannot say it is late, and one with a new time counts down to that.
	const earlier = day(live({...gate, checkedAt: DateTime.toEpochMillis(at('09:29'))}))
	assert.deepStrictEqual(projection(earlier, stepOf(earlier, at('09:31')), at('09:31')).held, Option.none())
	const moved = day(fresh(now, {...gate, ...LATE}))
	assert.deepStrictEqual(projection(moved, stepOf(moved, now), now).held, Option.none())
})

function told(now: DateTime.Utc, fields: Partial<typeof RideTracking.Encoded>) {
	const rides = day(fresh(now, fields))
	return Array.map(projection(rides, stepOf(rides, now), now).legs, leg => [
		Option.getOrUndefined(leg.departsWas),
		Option.getOrUndefined(leg.arrivesWas),
		Option.getOrUndefined(leg.late),
		leg.goAt,
		`${leg.paces.waiting}, ${leg.paces.going}`,
		Option.getOrUndefined(Option.map(leg.onward, Struct.get('text')))
	])
}

it('tells each leg what the phone turns to on its own clock: the minutes late, when to go, both colours and the change', () => {
	const next = [undefined, undefined, undefined, at('13:10'), 'healthy, warning', undefined]
	assert.deepStrictEqual(told(at('08:50'), {...LATE, ...LANDS}), [
		['10:30', '11:35', 50, at('09:50'), 'error, error', '1\u00A0h\u00A015\u00A0min'],
		next
	])
	// Back on time, nothing says it was late; leaving earlier strikes nothing either.
	const punctual = [undefined, undefined, undefined, at('09:00'), 'healthy, warning', '2\u00A0h\u00A005\u00A0min']
	assert.deepStrictEqual(told(at('08:50'), {}), [punctual, next])
	assert.deepStrictEqual(told(at('08:50'), {departureEstimated: DateTime.toEpochMillis(at('09:25'))}), [punctual, next])
})

it('tells the phone at once of every minute the departure moves, and lets the landing wait', () => {
	const now = at('08:50')
	function urgency(departs: string, lands: string) {
		const rides = day(
			fresh(now, {
				arrivalEstimated: DateTime.toEpochMillis(at(lands)),
				departureEstimated: DateTime.toEpochMillis(at(departs))
			})
		)
		return urgencyOf(seenOf(projection(rides, stepOf(rides, now), now), now))
	}
	assert.isFalse(Equal.equals(urgency('09:42', '11:47'), urgency('09:38', '11:47')))
	assert.isTrue(Equal.equals(urgency('09:42', '11:47'), urgency('09:42', '11:49')))
})

it('has nothing new to send for what the phone already does by its clock, or for a report that says the same', () => {
	const gate = {departureGate: 'D5'}
	function shows(asked: string, fields: Partial<typeof RideTracking.Encoded>, now: string) {
		const rides = day(fresh(at(asked), fields))
		return seenOf(projection(rides, stepOf(rides, at(asked)), at(asked)), at(now))
	}
	const left = {...gate, departureActual: DateTime.toEpochMillis(at('09:30')), state: 'airborne'} as const
	// Checked again, boarding, and gone as planned: the platform behind it no longer matters.
	assert.deepStrictEqual(shows('08:40', gate, '08:42'), shows('08:42', gate, '08:42'))
	assert.deepStrictEqual(shows('08:40', gate, '09:05'), shows('09:05', gate, '09:05'))
	assert.deepStrictEqual(shows('08:40', gate, '09:35'), shows('09:35', left, '09:35'))
	// Nor does a landing on time, after which the phone shows the next leg.
	assert.deepStrictEqual(shows('09:35', left, '11:36').legs[0]?.title, 'FR 206')
	// Another gate, a minute's delay, a later landing and a ride still at its gate are news.
	for (const news of [{departureGate: 'D6'}, {...gate, ...LATE}, {...gate, ...LANDS}, {}]) {
		assert.notDeepEqual(shows('08:40', gate, '08:42'), shows('08:42', news, '08:42'))
	}
	assert.notDeepEqual(shows('08:40', gate, '09:35'), shows('09:35', gate, '09:35'))
	// So is a departure moved by seconds: the phone turns to on board at that very moment.
	const later = {...gate, departureEstimated: DateTime.toEpochMillis(at('09:30')) + 45_000}
	assert.notDeepEqual(shows('09:28', gate, '09:28'), shows('09:28', later, '09:28'))
})

it('tells a phone still on the way what becomes of the ride after it, and nothing it does not draw', () => {
	function shows(
		now: string,
		first: Partial<typeof RideTracking.Encoded>,
		second: Partial<typeof RideTracking.Encoded>
	) {
		const rides = day(fresh(at(now), {state: 'airborne', ...first}), fresh(at(now), second))
		return seenOf(projection(rides, stepOf(rides, at(now)), at(now)), at('13:44'))
	}
	// Still making the connection with gate D5, then delayed past departure so the connection is missed.
	const making = {arrivalEstimated: DateTime.toEpochMillis(at('13:35'))}
	const missed = {arrivalEstimated: DateTime.toEpochMillis(at('14:05'))}
	const gone = {departureActual: DateTime.toEpochMillis(at('13:40')), state: 'airborne'} as const
	assert.notDeepEqual(shows('13:30', making, {departureGate: 'D5'}), shows('13:44', missed, gone))
	// Past its landing, all that shows of the next ride is its name and gate.
	const moved = {arrivalEstimated: DateTime.toEpochMillis(at('15:05'))}
	assert.deepStrictEqual(shows('11:40', {}, {}), shows('11:40', {}, moved))
	const before = shows('11:40', {}, {departureGate: 'D5'})
	assert.isFalse(Equal.equals(urgencyOf(before), urgencyOf(shows('11:40', {}, {departureGate: 'D6'}))))
})

function alighting(now: string, fields: Partial<typeof RideTracking.Encoded>, rides: number) {
	const all = Array.take(day(fresh(at(now), {state: 'airborne', ...fields}), fresh(at(now), {})), rides)
	const journey = Array.isReadonlyArrayNonEmpty(all) ? all : day(fresh(at(now), {}))
	return seenOf(projection(journey, stepOf(journey, at(now)), at(now)), at(now))
}

it('sends where a ride gets in only where no ride follows, and that it is over before its time', () => {
	const six = {arrivalGate: '6'}
	const eight = {arrivalGate: '8'}
	assert.deepStrictEqual(alighting('11:00', six, 2), alighting('11:00', eight, 2))
	assert.notDeepEqual(alighting('11:00', six, 1), alighting('11:00', eight, 1))
	assert.notDeepEqual(alighting('11:00', six, 1), alighting('11:00', {...six, state: 'landed'}, 1))
})

it('counts down the wait for a ride still on its way past its time', () => {
	assert.deepStrictEqual(
		Array.map(['13:10', '13:25', '13:35'], now => {
			const rides = day(
				fresh(at(now), {arrivalEstimated: DateTime.toEpochMillis(at('13:20')), state: 'airborne'}),
				fresh(at(now), {})
			)
			return Option.map(
				projection(rides, stepOf(rides, at(now)), at(now)).legs[0]?.onward ?? Option.none(),
				Struct.get('text')
			)
		}),
		[Option.some('20\u00A0min'), Option.some('15\u00A0min'), Option.some('5\u00A0min')]
	)
})

function checked(now: string) {
	const rides = day(fresh(at(now), {departureGate: 'D5'}))
	return projection(rides, stepOf(rides, at(now)), at(now))
}

it('renews a gate that still holds only before the phone would call it the last one seen', () => {
	assert.deepStrictEqual(
		Array.map(['08:45', '08:50', '08:55', '09:00'], now => lapses(checked('08:40'), checked(now))),
		[false, false, true, true]
	)
})

it('lets only the report of a ride still to board go quiet on the phone', () => {
	const now = at('09:40')
	const flying = fresh(now, {
		departureActual: DateTime.toEpochMillis(at('09:35')),
		departureGate: 'D5',
		state: 'airborne'
	})
	const alone = day(flying)
	assert.deepStrictEqual(projection(alone, stepOf(alone, now), now).freshUntil, Option.none())
	const followed = day(flying, fresh(now, {departureGate: 'D6'}))
	assert.isTrue(Option.isSome(projection(followed, stepOf(followed, now), now).freshUntil))
})

it('covers every minute of a 28 hour day through repeated ActivityKit handovers', () => {
	const long = Array.make(Ride.make({...FIRST, arrives: DateTime.addDuration(at('09:30'), Duration.hours(25))}))
	assert.isTrue(
		Array.every(Array.range(0, 28 * 60 + 14), minute => {
			const now = DateTime.addDuration(at('06:30'), Duration.minutes(minute))
			return Option.exists(activeWindow(long, now, []), window =>
				pipe(window.start, DateTime.distance(window.end), Duration.isLessThanOrEqualTo(Duration.hours(7.5)))
			)
		})
	)
})

it('names the platform that holds beside the one it replaced, and drops the leg behind once it landed', () => {
	const now = at('08:50')
	const rides = day(
		fresh(now, {departureGate: 'K42', previousGate: 'K21', ...LATE, ...LANDS}),
		fresh(now, {departureGate: 'D6'})
	)
	assert.deepStrictEqual(posts(projection(rides, stepOf(rides, now), now)), [
		['FR 1234', Option.some('K42'), Option.some('K21')],
		['FR 206', Option.some('D6'), Option.none()]
	])
	const later = at('12:30')
	const connected = day(live({state: 'arrived', ...LANDS}), fresh(later, {departureGate: 'D7', previousGate: 'D6'}))
	assert.deepStrictEqual(posts(projection(connected, stepOf(connected, later), later)), [
		['FR 206', Option.some('D7'), Option.some('D6')]
	])
	// One nobody refreshed names its platform only as the last.
	const quiet = day(fresh(now, {departureGate: 'K42'}))
	assert.deepStrictEqual(
		projection(quiet, stepOf(quiet, at('09:10')), at('09:10')).legs[0]?.post,
		Option.some({label: 'Gate', last: Option.some(true as const), value: Option.some('K42'), was: Option.none()})
	)
})

it('says a cancelled train and a connection that is cancelled as problems, never as a healthy change', () => {
	const now = at('08:50')
	const rides = day(fresh(now, {}), fresh(now, {state: 'cancelled'}))
	const before = projection(rides, stepOf(rides, now), now)
	assert.deepStrictEqual(
		before.legs[0]?.onward,
		Option.some({post: Option.none(), text: 'Connection cancelled', tone: Option.some('error' as const)})
	)
	assert.deepStrictEqual(before.legs[1]?.problem, Option.some('Cancelled'))
	const dropped = day(fresh(now, {state: 'cancelled'}))
	const props = projection(dropped, stepOf(dropped, now), now)
	assert.deepStrictEqual(Array.map(props.legs, Struct.get('problem')), [Option.some('Cancelled')])
	assert.strictEqual(props.done.verb, 'Cancelled')
})

it('projects an escaped multi-leg ticket within APNs limits, from the leg underway', () => {
	const text = pipe('🚌"\\', Array.replicate(110), Array.join(''))
	const journey = Array.make(
		Ride.make(FIRST),
		...Array.map(Array.range(1, 8), hour =>
			Ride.make({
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
	assert.deepStrictEqual(props.legs[0]?.departsAt, at('16:00'))
	const channel = pipe('x', Array.replicate(128), Array.join(''))
	const body = {
		aps: {
			alert: alertText({body: text, title: text}),
			attributes: {startedAt: DateTime.toEpochMillis(now), url: `trips:///day/${FIRST.id}`},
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
