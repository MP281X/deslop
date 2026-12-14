import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Effect, Option, Schema} from 'effect'

import {TestClock} from 'effect/testing'

import {keptTickets} from './contract.ts'
import {itinerary, placesOf} from './screen.ts'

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
			Option.some({problem: 'warning', text: 'Delayed 20 min'}),
			Option.some({problem: 'warning', text: 'Boarding · Delayed 20 min'}),
			Option.some({problem: undefined, text: 'Taxiing'}),
			Option.some({problem: 'warning', text: 'Taxiing · Delayed 20 min'}),
			Option.some({problem: 'warning', text: 'In the air · Delayed 20 min'}),
			Option.some({problem: undefined, text: 'Landed'})
		]
	)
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
			legs: Array.map(section.legs, found => ({id: found.id, status: found.status})),
			title: section.title
		})),
		[
			{legs: [{id: today, status: Option.none()}], title: 'Today'},
			{legs: [{id: cancelled, status: Option.some('error')}], title: 'Tomorrow'}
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
		list.sections[0]?.legs[1]?.transfer,
		Option.some({text: '55 min to change · Stansted → Victoria', tight: false})
	)
	assert.isTrue(Option.isSome(boardingPass(inbound, all, at('23:40')).transfer))
	assert.isTrue(Option.isNone(boardingPass(inbound, all, at('17:00')).transfer))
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
