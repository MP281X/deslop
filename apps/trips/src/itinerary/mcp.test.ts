import {assert, it} from '@effect/vitest'

import {DateTime, Option, Schema} from 'effect'

import {legsOf} from './mcp.ts'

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
		{
			changes: [],
			date: 'Mon 23 Nov',
			departs: '10:20',
			late: Option.some('20\u00a0min late'),
			mode: 'flight',
			platform: Option.some('Gate A3 → B12'),
			route: 'Milan → London'
		}
	])
})
