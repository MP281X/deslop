import {assert, it} from '@effect/vitest'

import {Array, DateTime, Option, Schema, Struct} from 'effect'

import {Flight, FlightId, FlightTracking, Place, Traveller} from './contract.ts'
import {SummaryLeg, legsOf, summaryOf} from './mcp.ts'

function at(time: string) {
	return DateTime.makeUnsafe(`2026-11-23T${time}:00Z`)
}

const now = at('08:00')
const live = Schema.decodeSync(FlightTracking)({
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
	id: FlightId.make('11111111-0d0a-4a5e-9d8f-5b2a1c3d4e5f'),
	live: Option.some(live),
	mode: 'flight' as const,
	number: '1234',
	to: Schema.decodeSync(Place)({city: 'London', code: 'STN', name: 'London Stansted', timeZone: 'Europe/London'}),
	travellers: [
		Traveller.make({
			boardingGroup: Option.some('Priority'),
			boardingPass: true,
			coach: Option.none(),
			confirmation: Option.some('QXZ7PL'),
			name: Option.some('Ada Traveller'),
			seat: Option.some('14C'),
			status: 'confirmed' as const,
			ticket: Option.some('125 2345678901')
		})
	]
}
const flight = Flight.make(BOOKED)

it('tells a leg by route, times, gate or platform, lateness and what changed, and never who travels or their booking', () => {
	assert.deepStrictEqual(legsOf([flight], now), [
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
	const calm = Flight.make({
		...BOOKED,
		arrives: at('14:00'),
		departs: at('12:00'),
		id: FlightId.make('22222222-0d0a-4a5e-9d8f-5b2a1c3d4e5f'),
		live: Option.none()
	})
	const summary = summaryOf(legsOf([flight, calm], now))
	assert.strictEqual(summary.coming, 2)
	assert.deepStrictEqual(Array.map(summary.changed, Struct.get('route')), ['Milan → London'])
	assert.isTrue(Option.isSome(summary.next))
})
