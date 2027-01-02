import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Option, Schema, String, Struct} from 'effect'

import {activityRide, dayOf, itinerary, travelled} from './screen.ts'

import {RideId, Ride, RideTracking, Place, Reservation} from '#rides/contract.ts'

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

it('keeps an overnight flight and coach as one travel day, past ones whole', () => {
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
	assert.deepStrictEqual(
		Option.map(day.legs[0].onward, Struct.pick(['text', 'tone'])),
		Option.some({text: '55\u00A0min to change', tone: Option.none()})
	)
	const later = itinerary([inbound, coach], DateTime.addDuration(at('10:00'), Duration.days(1)))
	assert.deepStrictEqual(
		Array.map(later.behind, found => Array.map(found.legs, Struct.get('id'))),
		[[inbound.id, coach.id]]
	)
	// Years on, a link to its second ride still opens the whole day.
	const old = itinerary([inbound, coach], DateTime.addDuration(at('10:00'), Duration.days(1000)))
	assert.isTrue(travelled(old, coach.id))
	assert.deepStrictEqual(Option.map(dayOf(old, coach.id), Struct.get('id')), Option.some(inbound.id))
})

function uuid(index: number) {
	return `${String.padStart(index.toString(16), 8, '0')}-0d0a-4a5e-9d8f-5b2a1c3d4e5f`
}

function gated(gate: Option.Option<string>, checked: string) {
	const stamp = DateTime.toEpochMillis(at(checked))
	const live = Schema.decodeSync(RideTracking)({
		checkedAt: stamp,
		state: 'scheduled',
		statusCheckedAt: stamp,
		...Option.match(gate, {onNone: () => ({}), onSome: departureGate => ({departureGate, gateCheckedAt: stamp})})
	})
	return Ride.make({...BOOKED, live: Option.some(live)})
}

// The day's first leg as the list draws it.
function legOn(ride: Ride, options: {readonly at?: string; readonly current: boolean}) {
	const list = itinerary([ride], at(options.at ?? '08:05'), {current: options.current})
	return Option.getOrThrow(Array.head([...list.days, ...list.behind])).legs[0]
}

it('keeps the last reported gate in place on a saved board and withdraws a dropped gate', () => {
	const fresh = gated(Option.some('B12'), '08:00')
	// A fresh gate on a live board is the gate; on a saved board it is the last one known.
	assert.deepStrictEqual(legOn(fresh, {current: true}).seen, Option.none())
	const saved = legOn(fresh, {current: false})
	assert.deepStrictEqual(saved.gate, Option.none())
	assert.deepStrictEqual(saved.seen, Option.some({at: '09:00', value: 'B12'}))
	// An expired gate still carries its last check for the other surfaces.
	const expired = gated(Option.some('B12'), '06:00')
	assert.deepStrictEqual(legOn(expired, {at: '08:40', current: true}).seen, Option.some({at: '07:00', value: 'B12'}))
	// A report that dropped the gate leaves nothing, and a landed leg has no gate to wait at.
	const dropped = gated(Option.none(), '06:00')
	assert.deepStrictEqual(legOn(dropped, {at: '08:40', current: false}).seen, Option.none())
	assert.deepStrictEqual(legOn(fresh, {at: '12:00', current: false}).seen, Option.none())
})

it('marks only the later times and moved boarding, on live and saved trips', () => {
	const live = Schema.decodeSync(RideTracking)({
		arrivalEstimated: DateTime.toEpochMillis(at('10:58')),
		checkedAt: DateTime.toEpochMillis(at('08:00')),
		departureEstimated: DateTime.toEpochMillis(at('09:20')),
		departureGate: 'B14',
		gateCheckedAt: DateTime.toEpochMillis(at('08:00')),
		previousGate: 'B12',
		state: 'scheduled',
		statusCheckedAt: DateTime.toEpochMillis(at('08:00'))
	})
	const moved = Ride.make({...BOOKED, live: Option.some(live)})
	const fresh = legOn(moved, {current: true})
	assert.deepStrictEqual(fresh.gate, Option.some({previous: Option.some('B12'), value: 'B14'}))
	assert.deepStrictEqual(
		[fresh.departs, fresh.departsWas, fresh.arrives, fresh.arrivesWas, fresh.boarding],
		['10:20', Option.some('10:00'), '10:58', Option.none(), Option.some('09:50')]
	)
	assert.deepStrictEqual(legOn(moved, {current: false}), {
		...fresh,
		gate: Option.none(),
		seen: Option.some({at: '09:00', value: 'B14'})
	})
	const unchanged = legOn(gated(Option.none(), '08:00'), {current: true})
	assert.deepStrictEqual([unchanged.departsWas, unchanged.arrivesWas], [Option.none(), Option.none()])
})

it('tells a saved platform as last seen and keeps operational alerts separate', () => {
	const live = Schema.decodeSync(RideTracking)({
		checkedAt: DateTime.toEpochMillis(at('08:00')),
		departureGate: '9',
		gateCheckedAt: DateTime.toEpochMillis(at('08:00')),
		previousGate: '4',
		state: 'scheduled',
		statusCheckedAt: DateTime.toEpochMillis(at('08:00'))
	})
	const ride = Ride.make({...BOOKED, live: Option.some(live), mode: 'train'})
	const saved = legOn(ride, {current: false})
	assert.deepStrictEqual(saved.gate, Option.none())
	assert.deepStrictEqual(saved.seen, Option.some({at: '09:00', value: '9'}))
	assert.deepStrictEqual(legOn(ride, {current: true}).gate, Option.some({previous: Option.some('4'), value: '9'}))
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
	const day = Option.getOrThrow(Array.head(itinerary([first, second], now).days))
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
		Option.some(Schema.decodeSync(RideTracking)({checkedAt: CHECKED, state: 'arrived', statusCheckedAt: CHECKED}))
	),
	dayTrain(
		'a1000000-0000-4000-8000-000000009741',
		[MILANO, VERONA],
		['16:19', '18:22'],
		Option.some(
			Schema.decodeSync(RideTracking)({
				checkedAt: CHECKED,
				departureGate: '9',
				gateCheckedAt: CHECKED,
				state: 'scheduled',
				statusCheckedAt: CHECKED
			})
		)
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
			Option.map(found.onward, Struct.pick(['text', 'tone']))
		]),
		[
			[
				'RV 2018',
				'Torino Porta Nuova',
				'Milano Centrale',
				'14:50',
				Option.none(),
				Option.none(),
				Option.some({text: '23\u00A0min to change', tone: Option.none()})
			],
			[
				'RV 9741',
				'Milano Centrale',
				'Verona Porta Nuova',
				'16:19',
				Option.some('9'),
				Option.none(),
				Option.some({text: '54\u00A0min to change', tone: Option.none()})
			],
			['RV 3414', 'Verona Porta Nuova', 'Bolzano', '19:16', Option.none(), Option.none(), Option.none()]
		]
	)
})

it('keeps a tap on its own day through overlaps and ties', () => {
	const first = leg(BOOKED.id, at('11:00'))
	const second = leg(RideId.make('44444444-0d0a-4a5e-9d8f-5b2a1c3d4e5f'), at('12:00'))
	const board = itinerary([first, second], at('08:00'))
	assert.deepStrictEqual(activityRide(board, second.id), Option.some(second.id))
	assert.deepStrictEqual(activityRide(board, first.id), Option.some(first.id))
	const tied = itinerary([first, leg(second.id, first.arrives)], at('08:00'))
	assert.deepStrictEqual(activityRide(tied, first.id), Option.some(first.id))
	assert.deepStrictEqual(activityRide(itinerary([second], at('08:00')), first.id), Option.none())
	assert.deepStrictEqual(
		activityRide(itinerary(SAMPLE_DAY, rome('16:05')), RideId.make('a1000000-0000-4000-8000-000000002018')),
		Option.some(RideId.make('a1000000-0000-4000-8000-000000009741'))
	)
})
