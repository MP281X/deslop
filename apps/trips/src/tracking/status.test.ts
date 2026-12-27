import {assert, it} from '@effect/vitest'

import {Number, Array, DateTime, Duration, Option, Schema, Struct, pipe} from 'effect'

import {FaAirport, FaFlight} from './contract.ts'
import {flightTracking, isDue, pickFlight} from './status.ts'

import {stepOf} from '#journey/shared.ts'
import {alertsOf} from '#push/policy.ts'
import {RideId, Ride, RideTracking, Place, ProviderFlightId, Reservation} from '#rides/contract.ts'
import {checkEvery, gateAt} from '#rides/shared.ts'

const ANSWER = Schema.decodeSync(FaFlight.fromFlightAware)({
	cancelled: false,
	diverted: false,
	estimated_out: '2026-10-28T16:00:00Z',
	fa_flight_id: 'BAW553-1761600000-schedule-0001',
	gate_origin: 'B12',
	scheduled_out: '2026-10-28T15:40:00Z',
	terminal_origin: '3'
})
function rideAt(departs: DateTime.Utc, live: Ride['live'] = Option.none()) {
	return Ride.make({
		airline: 'British Airways',
		airlineCode: 'BA',
		arrives: DateTime.addDuration(departs, Duration.hours(2.5)),
		boardingAt: Option.none(),
		departs,
		from: Schema.decodeSync(Place)({city: 'Rome', code: 'FCO', name: 'Fiumicino', timeZone: 'Europe/Rome'}),
		id: RideId.make('7f0c8f8e-0d0a-4a5e-9d8f-5b2a1c3d4e5f'),
		live,
		mode: 'flight',
		number: '553',
		reservation: Reservation.make({boardingPass: false, status: 'confirmed'}),
		to: Schema.decodeSync(Place)({city: 'London', code: 'LHR', name: 'Heathrow', timeZone: 'Europe/London'})
	})
}

it('carries a provider cancellation into the island and one cancellation alert', () => {
	const now = DateTime.makeUnsafe(0)
	const ride = rideAt(
		DateTime.addDuration(now, Duration.hours(3)),
		Option.some(flightTracking(FaFlight.make(Struct.assign(ANSWER, {cancelled: true})), now, Option.none()))
	)
	assert.deepStrictEqual(checkEvery(ride, now), Option.none())
	assert.deepStrictEqual(Array.map(alertsOf(ride, now, {rides: []}), Struct.get('category')), ['cancelled'])
})

it('keeps the gate a flight left for the change it shows', () => {
	const first = flightTracking(
		FaFlight.make(Struct.assign(ANSWER, {gate: Option.some('A3')})),
		DateTime.makeUnsafe(1),
		Option.none()
	)
	const changed = flightTracking(ANSWER, DateTime.makeUnsafe(2), Option.some(first))
	assert.deepStrictEqual(
		[
			first.previousGate,
			changed.departureGate,
			changed.previousGate,
			flightTracking(ANSWER, DateTime.makeUnsafe(3), Option.some(changed)).previousGate
		],
		[Option.none(), Option.some('B12'), Option.some('A3'), Option.some('A3')]
	)
	assert.deepStrictEqual(
		[changed.state, changed.departureEstimated],
		['scheduled', Option.some(DateTime.makeUnsafe('2026-10-28T16:00:00Z'))]
	)
	assert.strictEqual(
		flightTracking(
			FaFlight.make(Struct.assign(ANSWER, {actualOff: Option.some(DateTime.makeUnsafe('2026-10-28T16:10:00Z'))})),
			DateTime.makeUnsafe(4),
			Option.none()
		).state,
		'airborne'
	)
})

it('checks a flight on a pace that quickens toward departure and stops at landing', () => {
	const departs = DateTime.makeUnsafe('2026-10-28T15:40:00Z')
	function paceAt(before: Duration.Duration, live: Option.Option<Partial<FaFlight>> = Option.none()) {
		const now = DateTime.subtractDuration(departs, before)
		const ride = rideAt(
			departs,
			Option.map(live, answer =>
				flightTracking(
					FaFlight.make({...Struct.pick(ANSWER, Struct.keys(FaFlight.fields)), gate: Option.none(), ...answer}),
					now,
					Option.none()
				)
			)
		)
		return Option.map(checkEvery(ride, now), Duration.toMinutes)
	}
	const onTime = Option.some({estimatedOut: Option.some(departs)})
	const gate = Option.some({estimatedOut: Option.some(departs), gate: Option.some('B12')})
	const airborne = Option.some({actualOff: Option.some(departs), estimatedOut: Option.some(departs)})
	assert.deepStrictEqual(
		[
			paceAt(Duration.hours(47)),
			paceAt(Duration.hours(46)),
			paceAt(Duration.hours(20)),
			paceAt(Duration.hours(5)),
			paceAt(Duration.hours(2)),
			paceAt(Duration.minutes(80), onTime),
			paceAt(Duration.minutes(40), gate),
			paceAt(Duration.minutes(-10), onTime),
			paceAt(Duration.minutes(-40), onTime),
			paceAt(Duration.minutes(-60), airborne),
			paceAt(Duration.minutes(-130), airborne),
			paceAt(Duration.minutes(-200), airborne),
			paceAt(Duration.minutes(-150), Option.some({actualOn: Option.some(departs)}))
		],
		[
			Option.none(),
			Option.some(360),
			Option.some(180),
			Option.some(30),
			Option.some(10),
			Option.some(2),
			Option.some(5),
			Option.some(5),
			Option.some(15),
			Option.some(15),
			Option.some(5),
			Option.some(15),
			Option.none()
		]
	)
})

it('takes the faster pace at each cutover itself', () => {
	const departs = DateTime.makeUnsafe('2026-10-28T15:40:00Z')
	const ride = rideAt(departs)
	assert.deepStrictEqual(
		Array.map([Duration.hours(24), Duration.hours(6), Duration.hours(3), Duration.minutes(90)], before =>
			Option.map(checkEvery(ride, DateTime.subtractDuration(departs, before)), Duration.toMinutes)
		),
		[Option.some(180), Option.some(30), Option.some(10), Option.some(2)]
	)
})

it('bounds the lookups of a flight that never reports', () => {
	const ride = Ride.make({
		...Struct.pick(rideAt(DateTime.makeUnsafe('2026-10-28T15:40:00Z')), Struct.keys(Ride.fields)),
		arrives: DateTime.makeUnsafe('2026-10-28T17:40:00Z')
	})

	const start = DateTime.subtractDuration(ride.departs, Duration.hours(48))
	assert.strictEqual(
		pipe(
			Array.makeBy(2 * 60 * (48 + 2 + 3), index => DateTime.addDuration(start, Duration.seconds(30 * index))),
			Array.reduce({attempted: Option.none<DateTime.Utc>(), lookups: 0}, (state, now) => {
				if (!isDue(ride, now, state.attempted)) return state
				return {attempted: Option.some(now), lookups: Number.increment(state.lookups)}
			}),
			state => state.lookups
		),
		98
	)
})

it('waits from the saved report after a restart forgot the last attempt', () => {
	const departs = DateTime.makeUnsafe('2026-10-28T15:40:00Z')
	const checkedAt = DateTime.subtractDuration(departs, Duration.minutes(70))
	const ride = rideAt(departs, Option.some(flightTracking(ANSWER, checkedAt, Option.none())))
	function after(since: Duration.Duration) {
		return isDue(ride, DateTime.addDuration(checkedAt, since), Option.none())
	}
	// The gate is posted, so the pace is five minutes.
	assert.deepStrictEqual(
		[after(Duration.seconds(30)), after(Duration.minutes(2.5)), after(Duration.minutes(5))],
		[false, false, true]
	)
})

it('calls live data stale after two missed checks, but never an arrival', () => {
	const departs = DateTime.makeUnsafe('2026-10-28T15:40:00Z')
	const now = DateTime.subtractDuration(departs, Duration.minutes(30))
	function live(checkedAt: DateTime.Utc, answer: FaFlight = ANSWER) {
		return rideAt(departs, Option.some(flightTracking(answer, checkedAt, Option.none())))
	}
	assert.deepStrictEqual(
		[
			gateAt(live(DateTime.subtractDuration(now, Duration.minutes(2))), now).stale,
			gateAt(live(DateTime.subtractDuration(now, Duration.minutes(15))), now).stale
		],
		[false, true]
	)
	const later = DateTime.addDuration(departs, Duration.hours(3))
	assert.deepStrictEqual(
		[
			gateAt(live(now), later).stale,
			gateAt(live(now, FaFlight.make(Struct.assign(ANSWER, {actualIn: Option.some(now)}))), later).stale
		],
		[true, false]
	)
})

it('calls the platform of a train old after two of its own missed checks, two minutes apart', () => {
	const departs = DateTime.makeUnsafe('2026-10-28T15:40:00Z')
	const checkedAt = DateTime.subtractDuration(departs, Duration.hours(2))
	const flight = rideAt(departs, Option.some(flightTracking(ANSWER, checkedAt, Option.none())))
	const train = Ride.make({...Struct.pick(flight, Struct.keys(Ride.fields)), mode: 'train'})
	assert.deepStrictEqual(
		Array.map([6, 7], minutes => gateAt(train, DateTime.addDuration(checkedAt, Duration.minutes(minutes))).stale),
		[false, true]
	)
})

it('keeps the flight it identified before while it is still near the booked time', () => {
	const booked = rideAt(
		DateTime.makeUnsafe('2026-10-28T15:40:00Z'),
		Option.some(
			flightTracking(
				FaFlight.make(Struct.assign(ANSWER, {id: ProviderFlightId.make('previous')})),
				DateTime.makeUnsafe(1),
				Option.none()
			)
		)
	)
	const origin = Option.some(FaAirport.make({iata: Option.some('FCO')}))
	const flights = [
		FaFlight.make(
			Struct.assign(ANSWER, {
				destination: Option.some(FaAirport.make({iata: Option.some('LHR')})),
				id: ProviderFlightId.make('other'),
				origin,
				scheduledOut: Option.some(booked.departs)
			})
		),
		FaFlight.make(
			Struct.assign(ANSWER, {
				destination: Option.some(FaAirport.make({iata: Option.some('STN')})),
				diverted: true,
				id: ProviderFlightId.make('previous'),
				origin,
				scheduledOut: Option.some(DateTime.addDuration(booked.departs, Duration.minutes(50)))
			})
		)
	]
	assert.deepStrictEqual(
		Option.map(pickFlight(flights, booked), Struct.get('id')),
		Option.some(ProviderFlightId.make('previous'))
	)
	assert.deepStrictEqual(
		Option.map(
			pickFlight(flights, Ride.make({...Struct.pick(booked, Struct.keys(Ride.fields)), live: Option.none()})),
			Struct.get('id')
		),
		Option.some(ProviderFlightId.make('other'))
	)
})

it('requires both booked airports, skips a closer wrong route and leaves ambiguous operations untracked', () => {
	const booked = rideAt(DateTime.makeUnsafe('2026-10-28T15:40:00Z'))
	const origin = Option.some(FaAirport.make({iata: Option.some('FCO')}))
	const right = FaFlight.make(
		Struct.assign(ANSWER, {
			destination: Option.some(FaAirport.make({iata: Option.some('LHR')})),
			id: ProviderFlightId.make('correct-route'),
			origin,
			scheduledOut: Option.some(DateTime.addDuration(booked.departs, Duration.minutes(20)))
		})
	)
	const wrong = FaFlight.make(
		Struct.assign(ANSWER, {
			destination: Option.some(FaAirport.make({iata: Option.some('STN')})),
			origin,
			scheduledOut: Option.some(booked.departs)
		})
	)
	const unknowable = FaFlight.make(Struct.assign(wrong, {destination: Option.none()}))
	assert.deepStrictEqual(pickFlight([wrong, unknowable, right], booked), Option.some(right))
	assert.deepStrictEqual(pickFlight([right, wrong, unknowable], booked), Option.some(right))
	assert.deepStrictEqual(pickFlight([wrong, unknowable], booked), Option.none())
	assert.deepStrictEqual(
		pickFlight([right, FaFlight.make(Struct.assign(right, {id: ProviderFlightId.make('also-credible')}))], booked),
		Option.none()
	)
})

it('ignores a newer check of a pre-takeoff snapshot, but accepts a real landing', () => {
	const departs = DateTime.makeUnsafe('2026-10-28T15:40:00Z')
	const tookOff = DateTime.addDuration(departs, Duration.minutes(15))
	const airborne = flightTracking(
		FaFlight.make(Struct.assign(ANSWER, {actualOff: Option.some(tookOff)})),
		tookOff,
		Option.none()
	)
	const unchanged = flightTracking(ANSWER, DateTime.addDuration(tookOff, Duration.minutes(4)), Option.some(airborne))
	assert.deepStrictEqual(unchanged, airborne)
	const late = DateTime.addDuration(departs, Duration.hours(4))
	assert.strictEqual(stepOf([rideAt(departs, Option.some(unchanged))], late).phase, 'airborne')
	const landed = flightTracking(
		FaFlight.make(Struct.assign(ANSWER, {actualOn: Option.some(late)})),
		late,
		Option.some(unchanged)
	)
	assert.strictEqual(landed.state, 'landed')
})

it('stops asking for a train as soon as the operator confirms arrival', () => {
	const now = DateTime.makeUnsafe('2026-10-28T15:40:00Z')
	const train = Ride.make({
		...Struct.pick(rideAt(DateTime.subtractDuration(now, '150 minutes')), Struct.keys(Ride.fields)),
		live: Option.some(
			Schema.decodeSync(RideTracking)({
				checkedAt: DateTime.toEpochMillis(DateTime.subtractDuration(now, '5 minutes')),
				state: 'arrived'
			})
		),
		mode: 'train'
	})
	assert.isFalse(isDue(train, now, Option.none()))
})
