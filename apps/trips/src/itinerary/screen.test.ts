import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Effect, HashSet, Number, Option, Schema, String, Struct, pipe} from 'effect'

import {TestClock} from 'effect/testing'

import {keptTickets, savedTrips} from './contract.ts'
import {itinerary, placesOf} from './screen.ts'
import {boardingPost} from './shared.ts'

import {reduceDocuments} from '#board/shared.ts'
import {
	Board,
	DocumentId,
	FlightDocument,
	FlightId,
	Flight,
	FlightTracking,
	Place,
	Traveller
} from '#flights/contract.ts'
import {lastKnownGate} from '#flights/shared.ts'
import {boardingPass} from '#pass/screen.ts'

const BOARDING = {boardingPass: false, status: 'confirmed'} as const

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
	id: FlightId.make('11111111-0d0a-4a5e-9d8f-5b2a1c3d4e5f'),
	mode: 'flight' as const,
	number: '1234',
	to: Schema.decodeSync(Place)({code: 'STN', name: 'London Stansted', timeZone: 'Europe/London'}),
	travellers: []
}

function status(time: string, state: FlightTracking['state'], departure: string) {
	const now = at(time)
	const live = Schema.decodeSync(FlightTracking)({
		checkedAt: DateTime.toEpochMillis(now),
		departureEstimated: DateTime.toEpochMillis(at(departure)),
		state
	})
	const flight = Flight.make({...BOOKED, live: Option.some(live)})
	return boardingPass(flight, [flight], now).status
}

it('shows the phase and puts a departure delay beside it until landing', () => {
	assert.deepStrictEqual(
		[
			status('08:40', 'scheduled', '09:20'),
			status('08:55', 'scheduled', '09:20'),
			status('09:05', 'departed', '09:00'),
			status('09:25', 'departed', '09:20'),
			status('09:30', 'airborne', '09:20'),
			status('11:20', 'landed', '09:20')
		],
		[
			Option.some({arrived: false, problem: 'warning', text: 'Delayed 20\u00a0min'}),
			Option.some({arrived: false, problem: 'warning', text: 'Boarding · Delayed 20\u00a0min'}),
			Option.some({arrived: false, problem: undefined, text: 'Taxiing'}),
			Option.some({arrived: false, problem: 'warning', text: 'Taxiing · Delayed 20\u00a0min'}),
			Option.some({arrived: false, problem: 'warning', text: 'In the air · Delayed 20\u00a0min'}),
			Option.some({arrived: true, problem: undefined, text: 'Landed'})
		]
	)
})

it('says a leg nothing reports on arrived once its booked arrival passed, and its length as the list does', () => {
	const ride = Flight.make({...BOOKED, live: Option.none(), mode: 'train'})
	const before = boardingPass(ride, [ride], at('10:00'))
	const after = boardingPass(ride, [ride], at('11:05'))
	assert.deepStrictEqual(
		[before.status, after.status],
		[
			Option.some({arrived: false, problem: undefined, text: 'Scheduled'}),
			Option.some({arrived: true, problem: undefined, text: 'Arrived'})
		]
	)
	assert.strictEqual(after.day, before.day)
})

function leg(id: FlightId, arrives: DateTime.Utc) {
	return Flight.make({
		...BOOKED,
		arrives,
		departs: DateTime.subtractDuration(arrives, Duration.hours(2)),
		id,
		live: Option.none()
	})
}

function ticket(flightId: FlightId, id: string, addedAt = at('08:00')) {
	return FlightDocument.make({addedAt, flightId, id: DocumentId.make(id), mime: 'application/pdf'})
}

it.effect(
	'keeps the tickets of flights ahead and of those landed within the day',
	Effect.fnUntraced(function* () {
		yield* TestClock.setTime(DateTime.toEpochMillis(at('12:00')))
		const landed = FlightId.make('11111111-0d0a-4a5e-9d8f-5b2a1c3d4e5f')
		const old = FlightId.make('22222222-0d0a-4a5e-9d8f-5b2a1c3d4e5f')
		const ahead = FlightId.make('33333333-0d0a-4a5e-9d8f-5b2a1c3d4e5f')
		const kept = yield* keptTickets(
			Board.make({
				documents: [
					ticket(landed, 'aaaaaaaa-0d0a-4a5e-9d8f-5b2a1c3d4e5f'),
					ticket(old, 'bbbbbbbb-0d0a-4a5e-9d8f-5b2a1c3d4e5f'),
					ticket(ahead, 'cccccccc-0d0a-4a5e-9d8f-5b2a1c3d4e5f')
				],
				flights: [
					leg(landed, at('09:00')),
					leg(old, DateTime.subtractDuration(at('09:00'), Duration.days(2))),
					leg(ahead, DateTime.addDuration(at('09:00'), Duration.days(3)))
				]
			})
		)
		assert.deepStrictEqual(kept, ['aaaaaaaa-0d0a-4a5e-9d8f-5b2a1c3d4e5f', 'cccccccc-0d0a-4a5e-9d8f-5b2a1c3d4e5f'])
	})
)

it('keeps a cancelled leg under its own day, named in its colour', () => {
	const today = FlightId.make('44444444-0d0a-4a5e-9d8f-5b2a1c3d4e5f')
	const cancelled = FlightId.make('55555555-0d0a-4a5e-9d8f-5b2a1c3d4e5f')
	const live = Schema.decodeSync(FlightTracking)({checkedAt: DateTime.toEpochMillis(at('06:00')), state: 'cancelled'})
	const list = itinerary(
		[
			leg(today, at('11:00')),
			Flight.make({
				...BOOKED,
				arrives: DateTime.addDuration(at('11:00'), Duration.days(1)),
				departs: DateTime.addDuration(at('09:00'), Duration.days(1)),
				id: cancelled,
				live: Option.some(live)
			})
		],
		at('06:00'),
		[]
	)
	assert.deepStrictEqual(
		Array.map(list.sections, section => ({
			legs: Array.map(section.legs, found => ({id: found.id, state: found.state.state})),
			title: section.title
		})),
		[
			{legs: [{id: today, state: 'progress'}], title: 'Today'},
			{legs: [{id: cancelled, state: 'error'}], title: 'Tomorrow'}
		]
	)
})

it('keeps an overnight bus transfer on the same day and selects tickets in date order', () => {
	const inbound = Flight.make({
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
	const coach = Flight.make({
		...BOOKED,
		airline: 'FlixBus',
		airlineCode: 'FlixBus',
		arrives: DateTime.addDuration(at('01:55'), Duration.days(1)),
		boardingAt: Option.none(),
		departs: DateTime.addDuration(at('00:25'), Duration.days(1)),
		from: Schema.decodeSync(Place)({bay: 'B5', city: 'London', name: 'Victoria', timeZone: 'Europe/London'}),
		id: FlightId.make('55555555-0d0a-4a5e-9d8f-5b2a1c3d4e5f'),
		live: Option.none(),
		mode: 'bus',
		number: 'N542',
		to: Schema.decodeSync(Place)({city: 'Oxford', name: 'Gloucester Green', timeZone: 'Europe/London'})
	})
	const old = ticket(inbound.id, 'aaaaaaaa-0d0a-4a5e-9d8f-5b2a1c3d4e5f')
	const latest = ticket(inbound.id, 'bbbbbbbb-0d0a-4a5e-9d8f-5b2a1c3d4e5f', at('10:30'))
	const documents = reduceDocuments([], {removed: [], reset: true, upserted: [old, latest]})
	const all = [inbound, coach]
	const list = itinerary(all, at('23:40'), documents)
	assert.strictEqual(list.sections.length, 1)
	assert.strictEqual(list.sections[0]?.legs.length, 2)
	assert.deepStrictEqual(list.sections[0]?.legs[0]?.ticket, Option.some(latest.id))
	assert.deepStrictEqual(
		Option.map(boardingPass(inbound, all, at('23:40')).connection, Struct.get('subtitle')),
		Option.some('55\u00a0min to change · Stansted → Victoria')
	)
	assert.isTrue(Option.isSome(boardingPass(inbound, all, at('23:40')).transfer))
	assert.isTrue(Option.isNone(boardingPass(inbound, all, at('17:00')).transfer))
})

it('keeps an overnight flight and coach as one travel day, with the station change after the flight, past ones whole', () => {
	const inbound = Flight.make({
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
	const coach = Flight.make({
		...BOOKED,
		airline: 'FlixBus',
		airlineCode: 'FlixBus',
		arrives: DateTime.addDuration(at('01:55'), Duration.days(1)),
		boardingAt: Option.none(),
		departs: DateTime.addDuration(at('00:25'), Duration.days(1)),
		from: Schema.decodeSync(Place)({bay: 'B5', city: 'London', name: 'Victoria', timeZone: 'Europe/London'}),
		id: FlightId.make('55555555-0d0a-4a5e-9d8f-5b2a1c3d4e5f'),
		live: Option.none(),
		mode: 'bus',
		number: 'N542',
		to: Schema.decodeSync(Place)({city: 'Oxford', name: 'Gloucester Green', timeZone: 'Europe/London'})
	})
	function journeys(now: DateTime.Utc) {
		return Array.map(itinerary([inbound, coach], now, []).sections, part => ({
			duration: part.duration,
			legs: Array.map(part.legs, found => ({onward: found.onward, state: found.state.state})),
			route: part.route
		}))
	}
	const change = Option.some({instruction: 'Stansted → Victoria', tight: false, wait: '55\u00a0min'})
	// The coach is the next departure, so it is in progress before it leaves.
	assert.deepStrictEqual(journeys(at('22:15')), [
		{
			duration: '4\u00a0h\u00a055\u00a0min',
			legs: [
				{onward: change, state: 'progress'},
				{onward: Option.none(), state: 'progress'}
			],
			route: 'Milan Bergamo → Oxford'
		}
	])
	// Once both legs are behind, the journey stays whole among the past ones.
	assert.deepStrictEqual(journeys(DateTime.addDuration(at('10:00'), Duration.days(1))), [
		{
			duration: '4\u00a0h\u00a055\u00a0min',
			legs: [
				{onward: change, state: 'healthy'},
				{onward: Option.none(), state: 'healthy'}
			],
			route: 'Milan Bergamo → Oxford'
		}
	])
})

// A train booked for the travellers, each with what their ticket prints.
function train(travellers: readonly (typeof Traveller.Encoded)[]) {
	return Flight.make({
		...BOOKED,
		live: Option.none(),
		mode: 'train',
		travellers: Array.map(travellers, found => Schema.decodeSync(Traveller)(found))
	})
}

it('calls a train coach printed without a seat a coach, never a seat, and keeps a coach beside its seats', () => {
	assert.deepStrictEqual(
		placesOf(
			train([
				{...BOARDING, coach: '7'},
				{...BOARDING, coach: '7'}
			])
		),
		Option.some({kind: 'coach', label: 'Coach', value: '7'})
	)
	assert.deepStrictEqual(
		placesOf(
			train([
				{...BOARDING, seat: '7 9A'},
				{...BOARDING, seat: '7 9B'}
			])
		),
		Option.some({kind: 'seat', label: 'Seats', value: 'Coach 7 · 9A · 9B'})
	)
	assert.deepStrictEqual(
		placesOf(
			train([
				{...BOARDING, coach: '7', seat: '9A'},
				{...BOARDING, coach: '8', seat: '9A'}
			])
		),
		Option.some({kind: 'seat', label: 'Seats', value: 'Coach 7 · 9A / Coach 8 · 9A'})
	)
	assert.deepStrictEqual(placesOf(train([])), Option.none())
})

function uuid(index: number) {
	return `${String.padStart(index.toString(16), 8, '0')}-0d0a-4a5e-9d8f-5b2a1c3d4e5f`
}

it.effect(
	'saves every trip ahead and only the recent history that fits, with the tickets of the flights kept',
	Effect.fnUntraced(function* () {
		const now = at('12:00')
		const ahead = leg(FlightId.make(uuid(0)), DateTime.addDuration(now, Duration.days(3)))
		// Twelve hundred past legs of about two kilobytes each: more than the copy may hold by count and by size.
		const name = Option.some(String.repeat('x', 2000))
		const history = Array.makeBy(1200, index => {
			const arrives = DateTime.subtractDuration(now, Duration.days(Number.sum(index, 2)))
			return Flight.make({
				...BOOKED,
				arrives,
				departs: DateTime.subtractDuration(arrives, Duration.hours(2)),
				id: FlightId.make(uuid(Number.increment(index))),
				live: Option.none(),
				travellers: [Traveller.make({...BOARDING, name})]
			})
		})
		const board = Board.make({
			documents: [
				ticket(ahead.id, uuid(9000)),
				...Array.map(history, (flight, index) => ticket(flight.id, uuid(10_000 + index)))
			],
			flights: [...history, ahead]
		})
		const saved = yield* savedTrips(board, now)
		const kept = HashSet.fromIterable(Array.map(saved.flights, Struct.get('id')))
		const text = yield* Schema.encodeEffect(Schema.fromJsonString(Board))(saved)
		assert.isTrue(HashSet.has(kept, ahead.id), 'The trip ahead was dropped')
		assert.isTrue(text.length <= 1_400_000, `The saved board is ${text.length} characters`)
		assert.isTrue(saved.flights.length > 1 && saved.flights.length < 1000)
		// The history kept is the most recent, newest first as it was built.
		assert.deepStrictEqual(
			pipe(
				saved.flights,
				Array.filter(flight => flight.id !== ahead.id),
				Array.map(Struct.get('id'))
			),
			pipe(history, Array.take(Number.decrement(saved.flights.length)), Array.map(Struct.get('id')))
		)
		assert.isTrue(Array.every(saved.documents, doc => HashSet.has(kept, doc.flightId)))
		assert.isTrue(Array.some(saved.documents, doc => doc.flightId === ahead.id))
		// Saving the saved board again keeps it whole.
		assert.deepStrictEqual(yield* savedTrips(saved, now), saved)
		// With all 1,201 departures still ahead, size wins over count and the first departure takes priority.
		const future = yield* savedTrips(board, DateTime.subtractDuration(now, Duration.days(1300)))
		assert.isTrue((yield* Schema.encodeEffect(Schema.fromJsonString(Board))(future)).length <= 1_400_000)
		assert.deepStrictEqual(
			Array.map(future.flights, Struct.get('id')),
			pipe(history, Array.takeRight(future.flights.length), Array.map(Struct.get('id')))
		)
	})
)

it.effect(
	'keeps a ticket filed under two legs once',
	Effect.fnUntraced(function* () {
		yield* TestClock.setTime(DateTime.toEpochMillis(at('12:00')))
		const first = leg(FlightId.make(uuid(1)), DateTime.addDuration(at('12:00'), Duration.days(1)))
		const second = leg(FlightId.make(uuid(2)), DateTime.addDuration(at('12:00'), Duration.days(2)))
		const kept = yield* keptTickets(
			Board.make({documents: [ticket(first.id, uuid(7)), ticket(second.id, uuid(7))], flights: [first, second]})
		)
		assert.deepStrictEqual(kept, [uuid(7)])
	})
)

function gated(gate: Option.Option<string>, checked: string) {
	const live = Schema.decodeSync(FlightTracking)({
		checkedAt: DateTime.toEpochMillis(at(checked)),
		state: 'scheduled',
		...Option.match(gate, {onNone: () => ({}), onSome: departureGate => ({departureGate})})
	})
	return Flight.make({...BOOKED, live: Option.some(live)})
}

it('names the last known gate with its checked time when the gate expired or the board is saved', () => {
	const fresh = gated(Option.some('B12'), '08:00')
	const last = {checked: '09:00', label: 'Last known gate', value: 'B12'}
	// A fresh gate on a live board is the gate; on a saved board it is the last one known.
	assert.deepStrictEqual(lastKnownGate(fresh, at('08:05'), {current: true}), Option.none())
	assert.deepStrictEqual(lastKnownGate(fresh, at('08:05'), {current: false}), Option.some(last))
	const next = Option.getOrThrow(itinerary([fresh], at('08:05'), [], {current: false}).next)
	assert.isTrue(Option.isNone(next.post))
	assert.strictEqual(Option.getOrThrow(next.issue).text, 'Last known gate B12 · checked 09:00')
	const pass = boardingPass(fresh, [fresh], at('08:05'), {current: false})
	assert.deepStrictEqual(Option.map(pass.status, Struct.get('text')), Option.some('Scheduled'))
	assert.isFalse(Array.some(pass.moments, item => Option.isSome(item.spot)))
	assert.deepStrictEqual(
		Array.findFirst(pass.details, fact => fact.label === 'Last known gate'),
		Option.some({label: 'Last known gate', symbol: 'door.left.hand.open', value: 'B12 · checked 09:00'})
	)
	// An expired gate stops being advertised, and the list names it as the last one known.
	const expired = gated(Option.some('B12'), '06:00')
	assert.deepStrictEqual(boardingPost(expired, at('08:40')), Option.some('Last known gate B12'))
	assert.deepStrictEqual(
		Option.map(lastKnownGate(expired, at('08:40'), {current: true}), Struct.get('checked')),
		Option.some('07:00')
	)
	// A report that dropped the gate leaves nothing, and a landed leg has no gate to wait at.
	assert.deepStrictEqual(lastKnownGate(gated(Option.none(), '06:00'), at('08:40'), {current: false}), Option.none())
	assert.deepStrictEqual(lastKnownGate(fresh, at('12:00'), {current: false}), Option.none())
})

// The day's first leg as the list draws it.
function legOn(flight: Flight, options: {readonly current: boolean}) {
	return Option.getOrThrow(
		Array.head(itinerary([flight], at('08:05'), [], {current: options.current}).sections[0]?.legs ?? [])
	)
}

it('reads a saved board’s gate change as the last known gate in the list, as the pass does', () => {
	const live = Schema.decodeSync(FlightTracking)({
		checkedAt: DateTime.toEpochMillis(at('08:00')),
		departureGate: 'B14',
		previousGate: 'B12',
		state: 'scheduled'
	})
	const moved = Flight.make({...BOOKED, live: Option.some(live)})
	// Live, the change is current and needs attention.
	const fresh = legOn(moved, {current: true})
	assert.deepStrictEqual(
		[fresh.changed, fresh.gate, fresh.post, fresh.state],
		[true, Option.some('B14'), Option.some('Gate B14'), {state: 'warning', text: 'Gate B12 → B14'}]
	)
	assert.strictEqual(fresh.label, 'FR1234, Milan Bergamo to London Stansted, 10:00, Gate changed to B14')
	// Saved, the same gate is only the last one known, in the words the pass uses.
	const saved = legOn(moved, {current: false})
	const pass = boardingPass(moved, [moved], at('08:05'), {current: false})
	assert.deepStrictEqual(
		[saved.changed, saved.gate, saved.post, saved.state.state],
		[false, Option.none(), Option.some('Last known gate B14'), 'progress']
	)
	assert.deepStrictEqual(
		Array.findFirst(pass.details, fact => fact.label === 'Last known gate'),
		Option.some({label: 'Last known gate', symbol: 'door.left.hand.open', value: 'B14 · checked 09:00'})
	)
})

it('says which tickets this device holds', () => {
	const flight = leg(FlightId.make(uuid(1)), at('11:00'))
	const pass = boardingPass(flight, [flight], at('08:00'), {
		documents: [ticket(flight.id, uuid(5)), ticket(flight.id, uuid(6))],
		saved: [DocumentId.make(uuid(6))]
	})
	assert.deepStrictEqual(Array.map(pass.documents, Struct.get('saved')), [false, true])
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
	live: Option.Option<FlightTracking>
) {
	return Flight.make({
		airline: 'Trenitalia',
		airlineCode: 'RV',
		arrives: rome(times[1]),
		boardingAt: Option.none(),
		departs: rome(times[0]),
		from: ends[0],
		id: FlightId.make(id),
		live,
		mode: 'train',
		number: String.slice(id, -4),
		to: ends[1],
		travellers: [Traveller.make({...BOARDING, name: Option.some('Ada')})]
	})
}

// The plan's sample day: Torino → Milano → Verona → Bolzano, the first train arrived at 15:56 on platform 10.
const SAMPLE_DAY = [
	dayTrain(
		'a1000000-0000-4000-8000-000000002018',
		[TORINO, MILANO],
		['14:50', '15:56'],
		Option.some(Schema.decodeSync(FlightTracking)({arrivalPlatform: '10', checkedAt: CHECKED, state: 'arrived'}))
	),
	dayTrain(
		'a1000000-0000-4000-8000-000000009741',
		[MILANO, VERONA],
		['16:19', '18:22'],
		Option.some(Schema.decodeSync(FlightTracking)({checkedAt: CHECKED, departureGate: '9', state: 'scheduled'}))
	),
	dayTrain(
		'a1000000-0000-4000-8000-000000003414',
		[VERONA, station('Bolzano', 'Bolzano')],
		['19:16', '20:49'],
		Option.none()
	)
]

it('groups a travel day under its route, with the next departure in progress and the change after each train', () => {
	const day = itinerary(SAMPLE_DAY, rome('16:05'), []).sections[0]
	assert.deepStrictEqual(
		{duration: day?.duration, route: day?.route},
		{duration: '5\u00a0h\u00a059\u00a0min', route: 'Torino → Bolzano'}
	)
	// Each train by its joined number over its stations, its departure over its current platform.
	assert.deepStrictEqual(
		Array.map(day?.legs ?? [], found => [
			found.number,
			found.ends,
			found.departs,
			found.gate,
			found.state,
			found.onward
		]),
		[
			[
				'RV2018',
				'Torino Porta Nuova → Milano C.le',
				'14:50',
				Option.none(),
				{state: 'healthy', text: 'Arrived 15:56'},
				Option.some({instruction: 'Platform 10 → 9', tight: false, wait: '23\u00a0min'})
			],
			[
				'RV9741',
				'Milano C.le → Verona Porta Nuova',
				'16:19',
				Option.some('9'),
				{state: 'progress', text: 'In 14\u00a0min'},
				Option.some({instruction: 'Change trains', tight: false, wait: '54\u00a0min'})
			],
			[
				'RV3414',
				'Verona Porta Nuova → Bolzano',
				'19:16',
				Option.none(),
				{state: 'inactive', text: 'Scheduled'},
				Option.none()
			]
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
	return Option.map(Array.head(itinerary([ride], rome('07:00'), []).sections[0]?.legs ?? []), Struct.get('ends'))
}

it('tells a train’s stations apart by their province codes and own names, and a ride within one city by its stations alone', () => {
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
			Option.some('MI C.le → RM Termini'),
			Option.some('Termini → Tiburtina'),
			Option.some('BG → RM Termini'),
			Option.some('VE → MI')
		]
	)
})

it('names a platform once when the change stays on it', () => {
	const same = [
		dayTrain(
			'a1000000-0000-4000-8000-000000002018',
			[TORINO, MILANO],
			['14:50', '15:56'],
			Option.some(Schema.decodeSync(FlightTracking)({arrivalPlatform: '10', checkedAt: CHECKED, state: 'arrived'}))
		),
		dayTrain(
			'a1000000-0000-4000-8000-000000009741',
			[MILANO, VERONA],
			['16:19', '18:22'],
			Option.some(Schema.decodeSync(FlightTracking)({checkedAt: CHECKED, departureGate: '10', state: 'scheduled'}))
		)
	]
	assert.deepStrictEqual(
		Option.map(
			itinerary(same, rome('16:05'), []).sections[0]?.legs[0]?.onward ?? Option.none(),
			Struct.get('instruction')
		),
		Option.some('Platform 10')
	)
})
