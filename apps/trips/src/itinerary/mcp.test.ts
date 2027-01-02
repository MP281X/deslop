import {assert, it} from '@effect/vitest'

import {Array, DateTime, Option, Schema} from 'effect'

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
	gateCheckedAt: DateTime.toEpochMillis(now),
	previousGate: 'A3',
	state: 'scheduled',
	statusCheckedAt: DateTime.toEpochMillis(now)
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
			arrives: Option.some('11:00'),
			boards: Option.some('09:50'),
			changes: Option.none(),
			date: 'Mon 23 Nov',
			departs: '10:20',
			late: Option.some('20\u00A0min late'),
			mode: 'flight',
			number: 'FR 1234',
			onward: Option.none(),
			platform: Option.some('Gate A3 → B12'),
			route: 'Milan Bergamo → London Stansted'
		}
	])
})

it('still tells that a ride left late once `late` is how it lands', () => {
	const departed = Schema.decodeSync(RideTracking)({
		arrivalEstimated: DateTime.toEpochMillis(at('11:08')),
		checkedAt: DateTime.toEpochMillis(at('09:55')),
		departureActual: DateTime.toEpochMillis(at('09:20')),
		state: 'departed',
		statusCheckedAt: DateTime.toEpochMillis(at('09:55'))
	})
	const legs = legsOf([Ride.make({...BOOKED, live: Option.some(departed)})], at('10:00'))
	assert.deepStrictEqual(
		Array.map(legs, leg => [Option.getOrUndefined(leg.changes), leg.late]),
		[[['Leaves 20\u00A0min late'], Option.some('8\u00A0min late')]]
	)
})

it('tells a late landing once, and only the booked departure of a cancelled ride', () => {
	const landing = Schema.decodeSync(RideTracking)({
		arrivalEstimated: DateTime.toEpochMillis(at('11:20')),
		checkedAt: DateTime.toEpochMillis(at('09:55')),
		departureActual: DateTime.toEpochMillis(at('09:00')),
		state: 'airborne',
		statusCheckedAt: DateTime.toEpochMillis(at('09:55'))
	})
	const early = Schema.decodeSync(RideTracking)({
		checkedAt: DateTime.toEpochMillis(now),
		departureEstimated: DateTime.toEpochMillis(at('08:50')),
		state: 'cancelled',
		statusCheckedAt: DateTime.toEpochMillis(now)
	})
	assert.deepStrictEqual(
		Array.map(
			[
				...legsOf([Ride.make({...BOOKED, live: Option.some(landing)})], at('10:00')),
				...legsOf([Ride.make({...BOOKED, live: Option.some(early)})], now)
			],
			leg => [Option.getOrUndefined(leg.changes), leg.late, leg.departs, leg.arrives, leg.boards]
		),
		[
			[undefined, Option.some('20\u00A0min late'), '10:00', Option.some('11:20'), Option.some('09:30')],
			[['Cancelled'], Option.none(), '10:00', Option.none(), Option.none()]
		]
	)
})

it('never calls a ride still moving past its arrival on time, and keeps any reported lateness', () => {
	const onTimeOverdue = Schema.decodeSync(RideTracking)({
		checkedAt: DateTime.toEpochMillis(at('11:20')),
		departureActual: DateTime.toEpochMillis(at('09:00')),
		state: 'airborne',
		statusCheckedAt: DateTime.toEpochMillis(at('11:20'))
	})
	const delayedOverdue = Schema.decodeSync(RideTracking)({
		arrivalEstimated: DateTime.toEpochMillis(at('11:15')),
		checkedAt: DateTime.toEpochMillis(at('11:20')),
		departureActual: DateTime.toEpochMillis(at('09:00')),
		state: 'airborne',
		statusCheckedAt: DateTime.toEpochMillis(at('11:20'))
	})
	const silentAirborne = Schema.decodeSync(RideTracking)({
		checkedAt: DateTime.toEpochMillis(at('10:40')),
		departureActual: DateTime.toEpochMillis(at('09:00')),
		state: 'airborne',
		statusCheckedAt: DateTime.toEpochMillis(at('10:40'))
	})
	const landed = Schema.decodeSync(RideTracking)({
		arrivalActual: DateTime.toEpochMillis(at('11:20')),
		checkedAt: DateTime.toEpochMillis(at('11:20')),
		departureActual: DateTime.toEpochMillis(at('09:00')),
		state: 'landed',
		statusCheckedAt: DateTime.toEpochMillis(at('11:20'))
	})
	assert.deepStrictEqual(
		Array.map(
			[
				legsOf([Ride.make({...BOOKED, live: Option.some(onTimeOverdue), mode: 'train'})], at('11:20')),
				legsOf([Ride.make({...BOOKED, live: Option.some(delayedOverdue), mode: 'train'})], at('11:20')),
				legsOf([Ride.make({...BOOKED, live: Option.some(silentAirborne)})], at('11:20')),
				legsOf([Ride.make({...BOOKED, live: Option.some(landed)})], at('11:20'))
			],
			legs => Array.map(legs, leg => [leg.late, Option.getOrUndefined(leg.changes)])
		),
		[
			[[Option.none(), ['Check arrival']]],
			[[Option.some('15\u00A0min late'), ['Check arrival']]],
			[[Option.none(), ['No update since 11:40', 'Check arrival']]],
			[]
		]
	)
})
