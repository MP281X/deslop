import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Option, Schema, String, Struct} from 'effect'

import {itinerary} from './screen.ts'

import {RideId, Ride, RideTracking, Place, Reservation} from '#rides/contract.ts'
import {lastKnownGate} from '#rides/shared.ts'

const BOARDING = Reservation.make({boardingPass: false, status: 'confirmed'})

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
	id: RideId.make('11111111-0d0a-4a5e-9d8f-5b2a1c3d4e5f'),
	mode: 'flight' as const,
	number: '1234',
	reservation: BOARDING,
	to: Schema.decodeSync(Place)({code: 'STN', name: 'London Stansted', timeZone: 'Europe/London'})
}

it('marks an untracked ride past after arrival', () => {
	const ride = Ride.make({...BOOKED, live: Option.none(), mode: 'train'})
	const before = itinerary([ride], at('10:00')).days[0]
	const after = itinerary([ride], at('12:05')).days[0]
	assert.strictEqual(before?.legs[0]?.past, false)
	assert.strictEqual(after?.legs[0]?.past, true)
})

function leg(id: RideId, arrives: DateTime.Utc) {
	return Ride.make({
		...BOOKED,
		arrives,
		departs: DateTime.subtractDuration(arrives, Duration.hours(2)),
		id,
		live: Option.none()
	})
}

it('keeps a cancelled leg under its own day, named in its colour', () => {
	const today = RideId.make('44444444-0d0a-4a5e-9d8f-5b2a1c3d4e5f')
	const cancelled = RideId.make('55555555-0d0a-4a5e-9d8f-5b2a1c3d4e5f')
	const live = Schema.decodeSync(RideTracking)({checkedAt: DateTime.toEpochMillis(at('06:00')), state: 'cancelled'})
	const list = itinerary(
		[
			leg(today, at('11:00')),
			Ride.make({
				...BOOKED,
				arrives: DateTime.addDuration(at('11:00'), Duration.days(1)),
				departs: DateTime.addDuration(at('09:00'), Duration.days(1)),
				id: cancelled,
				live: Option.some(live)
			})
		],
		at('06:00')
	)
	assert.deepStrictEqual(
		Array.map(list.days, section => ({legs: Array.map(section.legs, found => ({failed: found.failed, id: found.id}))})),
		[{legs: [{failed: Option.none(), id: today}]}, {legs: [{failed: Option.some('Cancelled'), id: cancelled}]}]
	)
})

it('keeps an overnight bus transfer on the same day', () => {
	const inbound = Ride.make({
		...BOOKED,
		arrives: at('23:30'),
		departs: at('21:00'),
		live: Option.none(),
		to: Schema.decodeSync(Place)({
			city: 'London',
			code: 'STN',
			latitude: 51.88,
			longitude: 0.23,
			name: 'Stansted',
			timeZone: 'Europe/London'
		})
	})
	const coach = Ride.make({
		...BOOKED,
		airline: 'FlixBus',
		airlineCode: 'FlixBus',
		arrives: DateTime.addDuration(at('01:55'), Duration.days(1)),
		boardingAt: Option.none(),
		departs: DateTime.addDuration(at('00:25'), Duration.days(1)),
		from: Schema.decodeSync(Place)({bay: 'B5', city: 'London', name: 'Victoria', timeZone: 'Europe/London'}),
		id: RideId.make('55555555-0d0a-4a5e-9d8f-5b2a1c3d4e5f'),
		live: Option.none(),
		mode: 'bus',
		number: 'N542',
		to: Schema.decodeSync(Place)({city: 'Oxford', name: 'Gloucester Green', timeZone: 'Europe/London'})
	})
	const list = itinerary([inbound, coach], at('23:40'))
	assert.strictEqual(list.days.length, 1)
	const day = Option.getOrThrow(Array.head(list.days))
	assert.strictEqual(day.legs.length, 2)
	// The clock chooses no day: only a train does.
	assert.deepStrictEqual(list.selected, Option.none())
	assert.deepStrictEqual(day.legs[0].onward, Option.some({state: 'fine' as const, text: '55\u00a0min to change'}))
})

it('keeps an overnight flight and coach as one travel day, with the station change after the flight, past ones whole', () => {
	const inbound = Ride.make({
		...BOOKED,
		arrives: at('23:30'),
		departs: at('21:00'),
		live: Option.none(),
		to: Schema.decodeSync(Place)({
			city: 'London',
			code: 'STN',
			latitude: 51.88,
			longitude: 0.23,
			name: 'Stansted',
			timeZone: 'Europe/London'
		})
	})
	const coach = Ride.make({
		...BOOKED,
		airline: 'FlixBus',
		airlineCode: 'FlixBus',
		arrives: DateTime.addDuration(at('01:55'), Duration.days(1)),
		boardingAt: Option.none(),
		departs: DateTime.addDuration(at('00:25'), Duration.days(1)),
		from: Schema.decodeSync(Place)({bay: 'B5', city: 'London', name: 'Victoria', timeZone: 'Europe/London'}),
		id: RideId.make('55555555-0d0a-4a5e-9d8f-5b2a1c3d4e5f'),
		live: Option.none(),
		mode: 'bus',
		number: 'N542',
		to: Schema.decodeSync(Place)({city: 'Oxford', name: 'Gloucester Green', timeZone: 'Europe/London'})
	})
	function journeys(now: DateTime.Utc) {
		return Array.map(itinerary([inbound, coach], now).days, part => ({
			legs: Array.map(part.legs, found => ({failed: found.failed, onward: found.onward}))
		}))
	}
	const change = Option.some({state: 'fine' as const, text: '55\u00a0min to change'})
	// The coach is the next departure, so it is in progress before it leaves.
	assert.deepStrictEqual(journeys(at('22:15')), [
		{
			legs: [
				{failed: Option.none(), onward: change},
				{failed: Option.none(), onward: Option.none()}
			]
		}
	])
	// Once both legs are behind, the journey stays whole among the past ones.
	assert.deepStrictEqual(journeys(DateTime.addDuration(at('10:00'), Duration.days(1))), [
		{
			legs: [
				{failed: Option.none(), onward: change},
				{failed: Option.none(), onward: Option.none()}
			]
		}
	])
})

function uuid(index: number) {
	return `${String.padStart(index.toString(16), 8, '0')}-0d0a-4a5e-9d8f-5b2a1c3d4e5f`
}

function gated(gate: Option.Option<string>, checked: string) {
	const live = Schema.decodeSync(RideTracking)({
		checkedAt: DateTime.toEpochMillis(at(checked)),
		state: 'scheduled',
		...Option.match(gate, {onNone: () => ({}), onSome: departureGate => ({departureGate})})
	})
	return Ride.make({...BOOKED, live: Option.some(live)})
}

// The day's first leg as the list draws it.
function legOn(ride: Ride, options: {readonly current: boolean}) {
	return Option.getOrThrow(Array.head(itinerary([ride], at('08:05'), {current: options.current}).days[0]?.legs ?? []))
}

it('keeps the last reported gate in place on a saved board and withdraws a dropped gate', () => {
	const fresh = gated(Option.some('B12'), '08:00')
	const last = {checked: '09:00', value: 'B12'}
	// A fresh gate on a live board is the gate; on a saved board it is the last one known.
	assert.deepStrictEqual(lastKnownGate(fresh, at('08:05'), {current: true}), Option.none())
	assert.deepStrictEqual(lastKnownGate(fresh, at('08:05'), {current: false}), Option.some(last))
	const saved = legOn(fresh, {current: false})
	assert.deepStrictEqual(saved.gate, Option.none())
	assert.deepStrictEqual(Option.map(saved.seen, Struct.get('value')), Option.some('B12'))
	// An expired gate still carries its last check for the other surfaces.
	const expired = gated(Option.some('B12'), '06:00')
	assert.deepStrictEqual(
		Option.map(lastKnownGate(expired, at('08:40'), {current: true}), Struct.get('checked')),
		Option.some('07:00')
	)
	// A report that dropped the gate leaves nothing, and a landed leg has no gate to wait at.
	assert.deepStrictEqual(lastKnownGate(gated(Option.none(), '06:00'), at('08:40'), {current: false}), Option.none())
	assert.deepStrictEqual(lastKnownGate(fresh, at('12:00'), {current: false}), Option.none())
})

it('marks only the changed values, including early arrivals and moved boarding, on live and saved trips', () => {
	const live = Schema.decodeSync(RideTracking)({
		arrivalEstimated: DateTime.toEpochMillis(at('10:58')),
		checkedAt: DateTime.toEpochMillis(at('08:00')),
		departureEstimated: DateTime.toEpochMillis(at('09:20')),
		departureGate: 'B14',
		previousGate: 'B12',
		state: 'scheduled'
	})
	const moved = Ride.make({...BOOKED, live: Option.some(live)})
	const fresh = legOn(moved, {current: true})
	assert.deepStrictEqual(fresh.gate, Option.some({label: 'Gate', previous: Option.some('B12'), value: 'B14'}))
	assert.deepStrictEqual(
		[fresh.departs, fresh.departsWas, fresh.arrives, fresh.arrivesWas, fresh.boarding],
		['10:20', Option.some('10:00'), '10:58', Option.some('11:00'), Option.some('09:50')]
	)
	assert.deepStrictEqual(legOn(moved, {current: false}), {
		...fresh,
		gate: Option.none(),
		seen: Option.some({at: '09:00', label: 'Gate', value: 'B14'})
	})
	const unchanged = legOn(gated(Option.none(), '08:00'), {current: true})
	assert.deepStrictEqual([unchanged.departsWas, unchanged.arrivesWas], [Option.none(), Option.none()])
})

it('tells a saved platform as last seen and keeps operational alerts separate', () => {
	const live = Schema.decodeSync(RideTracking)({
		checkedAt: DateTime.toEpochMillis(at('08:00')),
		departureGate: '9',
		previousGate: '4',
		state: 'scheduled'
	})
	const ride = Ride.make({...BOOKED, live: Option.some(live), mode: 'train'})
	const saved = legOn(ride, {current: false})
	assert.deepStrictEqual(saved.gate, Option.none())
	assert.deepStrictEqual(saved.seen, Option.some({at: '09:00', label: 'Platform', value: '9'}))
	assert.deepStrictEqual(
		legOn(ride, {current: true}).gate,
		Option.some({label: 'Platform', previous: Option.some('4'), value: '9'})
	)
	const diverted = Ride.make({
		...BOOKED,
		live: Option.some(RideTracking.make(Struct.assign(live, {state: 'diverted' as const})))
	})
	assert.deepStrictEqual(legOn(diverted, {current: false}).failed, Option.some('Diverted'))
})

it('opens the day of the chosen train, keeps its trains in journey order', () => {
	const first = leg(RideId.make(uuid(1)), at('11:00'))
	const second = Ride.make({
		...BOOKED,
		arrives: at('15:00'),
		departs: at('12:45'),
		from: first.to,
		id: RideId.make(uuid(2)),
		live: Option.none(),
		to: first.from
	})
	const now = at('11:10')
	// The second train is under way, yet the day keeps the order it runs in.
	const day = Option.getOrThrow(itinerary([first, second], now, {target: Option.some(second.id)}).selected)
	assert.strictEqual(day.active, second.id)
	assert.deepStrictEqual(Array.map(day.legs, Struct.get('id')), [first.id, second.id])
})

function rome(time: string) {
	return DateTime.makeUnsafe(`2026-12-11T${time}:00+01:00`)
}

function station(name: string, city: string) {
	return Schema.decodeSync(Place)({city, name, timeZone: 'Europe/Rome'})
}

const TORINO = station('Torino Porta Nuova', 'Torino')
const MILANO = station('Milano Centrale', 'Milano')
const VERONA = station('Verona Porta Nuova', 'Verona')
const CHECKED = DateTime.toEpochMillis(rome('16:04'))

// One train of the sample day, numbered by the end of its id.
function dayTrain(
	id: string,
	ends: readonly [Place, Place],
	times: readonly [string, string],
	live: Option.Option<RideTracking>
) {
	return Ride.make({
		airline: 'Trenitalia',
		airlineCode: 'RV',
		arrives: rome(times[1]),
		boardingAt: Option.none(),
		departs: rome(times[0]),
		from: ends[0],
		id: RideId.make(id),
		live,
		mode: 'train',
		number: String.slice(id, -4),
		reservation: BOARDING,
		to: ends[1]
	})
}

// The plan's sample day: Torino → Milano → Verona → Bolzano, the first train arrived at 15:56.
const SAMPLE_DAY = [
	dayTrain(
		'a1000000-0000-4000-8000-000000002018',
		[TORINO, MILANO],
		['14:50', '15:56'],
		Option.some(Schema.decodeSync(RideTracking)({checkedAt: CHECKED, state: 'arrived'}))
	),
	dayTrain(
		'a1000000-0000-4000-8000-000000009741',
		[MILANO, VERONA],
		['16:19', '18:22'],
		Option.some(Schema.decodeSync(RideTracking)({checkedAt: CHECKED, departureGate: '9', state: 'scheduled'}))
	),
	dayTrain(
		'a1000000-0000-4000-8000-000000003414',
		[VERONA, station('Bolzano', 'Bolzano')],
		['19:16', '20:49'],
		Option.none()
	)
]

it('groups the trains of a travel day, with the next departure in progress and the change after each train', () => {
	const day = itinerary(SAMPLE_DAY, rome('16:05')).days[0]
	// Each train by its joined number over its stations, its departure over its current platform.
	assert.deepStrictEqual(
		Array.map(day?.legs ?? [], found => [
			found.number,
			found.from,
			found.to,
			found.departs,
			Option.map(found.gate, Struct.get('value')),
			found.failed,
			found.onward
		]),
		[
			[
				'RV 2018',
				'Torino Porta Nuova',
				'Milano Centrale',
				'14:50',
				Option.none(),
				Option.none(),
				Option.some({state: 'fine', text: '23\u00a0min to change'})
			],
			[
				'RV 9741',
				'Milano Centrale',
				'Verona Porta Nuova',
				'16:19',
				Option.some('9'),
				Option.none(),
				Option.some({state: 'fine', text: '54\u00a0min to change'})
			],
			['RV 3414', 'Verona Porta Nuova', 'Bolzano', '19:16', Option.none(), Option.none(), Option.none()]
		]
	)
})

// A train between two places, as its row names its ends.
function rideEnds(from: typeof Place.Encoded, to: typeof Place.Encoded) {
	const ride = dayTrain(
		'a1000000-0000-4000-8000-000000009515',
		[Schema.decodeSync(Place)(from), Schema.decodeSync(Place)(to)],
		['08:30', '11:40'],
		Option.none()
	)
	return Option.map(
		Array.head(itinerary([ride], rome('07:00')).days[0]?.legs ?? []),
		item => `${item.from} → ${item.to}`
	)
}

it('keeps the full station names at both ends, including within a city', () => {
	const roma = {city: 'Roma', code: 'RM', timeZone: 'Europe/Rome'}
	assert.deepStrictEqual(
		[
			rideEnds(
				{city: 'Milano', code: 'MI', name: 'Milano Centrale', timeZone: 'Europe/Rome'},
				{...roma, name: 'Roma Termini'}
			),
			rideEnds({...roma, name: 'Roma Termini'}, {...roma, name: 'Roma Tiburtina'}),
			rideEnds(
				{city: 'Bergamo', code: 'BG', name: 'Bergamo', timeZone: 'Europe/Rome'},
				{...roma, name: 'Roma Termini'}
			),
			rideEnds(
				{city: 'Venice', code: 'VE', name: 'Venezia Santa Lucia', timeZone: 'Europe/Rome'},
				{city: 'Milan', code: 'MI', name: 'Milano Centrale', timeZone: 'Europe/Rome'}
			)
		],
		[
			Option.some('Milano Centrale → Roma Termini'),
			Option.some('Roma Termini → Roma Tiburtina'),
			Option.some('Bergamo → Roma Termini'),
			Option.some('Venezia Santa Lucia → Milano Centrale')
		]
	)
})

it('tells an old platform as last seen and when, never as the platform now', () => {
	const ride = dayTrain(
		'a1000000-0000-4000-8000-000000009741',
		[MILANO, VERONA],
		['16:19', '18:22'],
		Option.some(Schema.decodeSync(RideTracking)({checkedAt: CHECKED, departureGate: '9', state: 'scheduled'}))
	)
	function posts(now: DateTime.Utc, options: {readonly current?: boolean} = {}) {
		const found = itinerary([ride], now, options).days[0]?.legs[0]
		return {gate: Option.map(found?.gate ?? Option.none(), Struct.get('value')), seen: found?.seen ?? Option.none()}
	}
	const seen = Option.some({at: '16:04', label: 'Platform', value: '9'})
	assert.deepStrictEqual(posts(rome('16:05')), {gate: Option.some('9'), seen: Option.none()})
	// The operator went quiet, or the board is a saved one.
	assert.deepStrictEqual(posts(rome('16:18')), {gate: Option.none(), seen})
	assert.deepStrictEqual(posts(rome('16:05'), {current: false}), {gate: Option.none(), seen})
})
