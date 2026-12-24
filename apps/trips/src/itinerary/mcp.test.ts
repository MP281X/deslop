import {assert, it} from '@effect/vitest'

import {Array, DateTime, Option, Schema, Struct} from 'effect'

import {SummaryLeg, legsOf, summaryOf} from './mcp.ts'

import {Ride, RideId, RideTracking, Place, Reservation} from '#rides/contract.ts'

function at(time: string) {
	return DateTime.makeUnsafe(`2026-11-23T${time}:00Z`)
}

const now = at('08:00')
const live = Schema.decodeSync(RideTracking)({
	checkedAt: DateTime.toEpochMillis(now),
	departureEstimated: DateTime.toEpochMillis(at('09:20')),
	departureGate: 'B12',
	previousGate: 'A3',
	state: 'scheduled'
})
const BOOKED = {
	airline: 'Ryanair',
	airlineCode: 'FR',
	arrives: at('11:00'),
	boardingAt: Option.some(at('08:30')),
	departs: at('09:00'),
	from: Schema.decodeSync(Place)({city: 'Milan', code: 'BGY', name: 'Milan Bergamo', timeZone: 'Europe/Rome'}),
	id: RideId.make('11111111-0d0a-4a5e-9d8f-5b2a1c3d4e5f'),
	live: Option.some(live),
	mode: 'flight' as const,
	number: '1234',
	reservation: Reservation.make({
		boardingGroup: Option.some('Priority'),
		boardingPass: true,
		confirmation: Option.some('QXZ7PL'),
		seat: Option.some('14C'),
		status: 'confirmed',
		ticket: Option.some('125 2345678901')
	}),
	to: Schema.decodeSync(Place)({city: 'London', code: 'STN', name: 'London Stansted', timeZone: 'Europe/London'})
}
const ride = Ride.make(BOOKED)

it('tells a leg by route, times, gate or platform, lateness and what changed, and never the seat or the booking', () => {
	assert.deepStrictEqual(legsOf([ride], now), [
		SummaryLeg.make({
			changes: ['Leaves 20\u00a0min late', 'Gate A3 → B12'],
			date: 'Mon 23 Nov',
			departs: '10:20',
			late: Option.some('20\u00a0min late'),
			mode: 'flight',
			platform: Option.some('Gate A3 → B12'),
			route: 'Milan → London'
		})
	])
})

it('gives the model the count, the next departure and only the changed legs', () => {
	const calm = Ride.make({
		...BOOKED,
		arrives: at('14:00'),
		departs: at('12:00'),
		id: RideId.make('22222222-0d0a-4a5e-9d8f-5b2a1c3d4e5f'),
		live: Option.none()
	})
	const summary = summaryOf(legsOf([ride, calm], now))
	assert.strictEqual(summary.coming, 2)
	assert.deepStrictEqual(Array.map(summary.changed, Struct.get('route')), ['Milan → London'])
	assert.isTrue(Option.isSome(summary.next))
})
