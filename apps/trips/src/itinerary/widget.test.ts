import {assert, it} from '@effect/vitest'

import {Array, DateTime, Option, Schema, Struct} from 'effect'

import {tripsWidget} from './widget.ts'

import {Place, Reservation, Ride, RideId, RideTracking} from '#rides/contract.ts'

const BOOKED = {
	airline: 'Ryanair',
	airlineCode: 'FR',
	arrives: DateTime.makeUnsafe('2026-11-23T11:00:00Z'),
	boardingAt: Option.none(),
	departs: DateTime.makeUnsafe('2026-11-23T09:00:00Z'),
	from: Schema.decodeSync(Place)({city: 'Milan', code: 'BGY', name: 'Milan Bergamo', timeZone: 'Europe/Rome'}),
	id: RideId.make('11111111-0d0a-4a5e-9d8f-5b2a1c3d4e5f'),
	live: Option.none(),
	mode: 'flight' as const,
	number: '1234',
	reservation: Reservation.make({boardingPass: false, status: 'confirmed'}),
	to: Schema.decodeSync(Place)({code: 'STN', name: 'London Stansted', timeZone: 'Europe/London'})
}
const RIDE = Ride.make(BOOKED)

it('shows the next ride at its stops’ own times, and none once it arrived', () => {
	const before = tripsWidget([RIDE], DateTime.makeUnsafe('2026-11-23T06:00:00Z'))
	assert.strictEqual(before.link, `/day/${RIDE.id}`)
	assert.strictEqual(before.spoken, 'Milan 10:00 to London Stansted 11:00')
	const after = tripsWidget([RIDE], DateTime.makeUnsafe('2026-11-23T11:30:00Z'))
	assert.deepStrictEqual([after.link, after.scene.rides], ['/', []])
})

it('marks a ride that won’t run, and names its day', () => {
	const live = Schema.decodeSync(RideTracking)({checkedAt: 0, state: 'cancelled'})
	const rides = tripsWidget(
		[Ride.make({...BOOKED, live: Option.some(live)})],
		DateTime.makeUnsafe('2026-11-20T06:00:00Z')
	).scene.rides
	assert.deepStrictEqual(
		Array.map(rides, ride => [ride.failed, ride.day]),
		[[Option.some('Cancelled'), Option.some('23 Nov')]]
	)
})

it('takes the day from the station it leaves, not from the server', () => {
	const tokyo = {
		arrives: DateTime.makeUnsafe('2026-11-23T03:00:00Z'),
		departs: DateTime.makeUnsafe('2026-11-22T22:00:00Z'),
		from: Schema.decodeSync(Place)({city: 'Tokyo', code: 'HND', name: 'Haneda', timeZone: 'Asia/Tokyo'})
	}
	const widget = tripsWidget([Ride.make({...BOOKED, ...tokyo})], DateTime.makeUnsafe('2026-11-22T10:00:00Z'))
	assert.strictEqual(widget.spoken, 'Tokyo 07:00 to London Stansted 03:00, 23 Nov')
})

it('lists the rides after the next one in the order they leave, each with its own address', () => {
	const later = Ride.make({
		...BOOKED,
		arrives: DateTime.makeUnsafe('2026-11-30T11:00:00Z'),
		departs: DateTime.makeUnsafe('2026-11-30T09:00:00Z'),
		id: RideId.make('22222222-0d0a-4a5e-9d8f-5b2a1c3d4e5f'),
		reservation: Reservation.make({boardingPass: false, seat: Option.some('12A'), status: 'confirmed'})
	})
	const scene = tripsWidget([later, RIDE], DateTime.makeUnsafe('2026-11-23T06:00:00Z')).scene
	assert.deepStrictEqual(
		Array.map(scene.rides, ride => [ride.link, ride.day, Array.map(ride.seat, Struct.get('value'))]),
		[
			[`/day/${RIDE.id}`, Option.none(), []],
			[`/day/${later.id}`, Option.some('30 Nov'), ['12A']]
		]
	)
})

it('leaves out a cancelled ride another took the place of, and says until when a platform holds', () => {
	const checkedAt = DateTime.toEpochMillis(DateTime.makeUnsafe('2026-11-23T08:40:00Z'))
	const cancelled = Ride.make({
		...BOOKED,
		arrives: DateTime.makeUnsafe('2026-11-23T12:00:00Z'),
		departs: DateTime.makeUnsafe('2026-11-23T10:00:00Z'),
		id: RideId.make('33333333-0d0a-4a5e-9d8f-5b2a1c3d4e5f'),
		live: Option.some(Schema.decodeSync(RideTracking)({checkedAt, state: 'cancelled'}))
	})
	const taken = Ride.make({
		...BOOKED,
		live: Option.some(
			Schema.decodeSync(RideTracking)({
				checkedAt,
				departureGate: '6',
				gateCheckedAt: checkedAt,
				state: 'scheduled',
				statusCheckedAt: checkedAt
			})
		)
	})
	const rides = tripsWidget([taken, cancelled], DateTime.makeUnsafe('2026-11-23T08:40:00Z')).scene.rides
	assert.deepStrictEqual(
		Array.map(rides, ride => [ride.link, Option.map(ride.post, Struct.get('value')), Option.isSome(ride.postUntil)]),
		[[`/day/${RIDE.id}`, Option.some('6'), true]]
	)
	const after = tripsWidget([taken, cancelled], DateTime.makeUnsafe('2026-11-23T11:10:00Z'))
	assert.isFalse(Array.some(after.scene.rides, ride => Option.isSome(ride.failed)))
})
