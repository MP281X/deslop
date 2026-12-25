import {assert, it} from '@effect/vitest'

import {DateTime, Option, Schema} from 'effect'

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
	assert.deepStrictEqual([after.link, after.scene.ride], ['/', Option.none()])
})

it('marks a ride that won’t run, and names its day', () => {
	const live = Schema.decodeSync(RideTracking)({checkedAt: 0, state: 'cancelled'})
	const ride = tripsWidget(
		[Ride.make({...BOOKED, live: Option.some(live)})],
		DateTime.makeUnsafe('2026-11-20T06:00:00Z')
	).scene.ride
	assert.isTrue(Option.exists(ride, shown => shown.failed && Option.isSome(shown.day)))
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
