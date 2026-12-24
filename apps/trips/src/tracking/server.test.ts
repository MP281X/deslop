import {assert, it} from '@effect/vitest'

import {DateTime, Duration, Effect, Layer, Option, Queue, Schema, Stream} from 'effect'

import {FetchHttpClient} from 'effect/http'
// oxlint-disable-next-line @deslop/lint/test-boundaries -- the test sets the month's count.
import {SqlClient} from 'effect/sql'
import {TestClock} from 'effect/testing'

import {layerMemoryStore} from '@deslop/runtime/server/store'

import {FaFlights} from './contract.ts'
import {FlightAware} from './flightaware.ts'
import {Tracking} from './server.ts'

import {FlightId, Flight, Place, Reservation} from '#flights/contract.ts'
import {Flights} from '#flights/server.ts'

// A ticket three hours out.
function ticket(now: DateTime.Utc, id: FlightId, confirmation: string, number = '553') {
	return Flight.make({
		airline: 'British Airways',
		airlineCode: 'BA',
		arrives: DateTime.addDuration(now, Duration.hours(5.5)),
		boardingAt: Option.none(),
		departs: DateTime.addDuration(now, Duration.hours(3)),
		from: Schema.decodeSync(Place)({code: 'FCO', name: 'Fiumicino', timeZone: 'Europe/Rome'}),
		id,
		live: Option.none(),
		mode: 'flight',
		number,
		reservation: Reservation.make({boardingPass: false, confirmation: Option.some(confirmation), status: 'confirmed'}),
		to: Schema.decodeSync(Place)({code: 'LHR', name: 'Heathrow', timeZone: 'Europe/London'})
	})
}

it.effect(
	'asks about a flight at its pace, one after another, until the month’s lookups are spent, and again the next month',
	Effect.fnUntraced(function* () {
		yield* TestClock.setTime(DateTime.toEpochMillis(DateTime.makeUnsafe('1970-01-31T23:55:00Z')))
		const start = yield* DateTime.now
		const booked = DateTime.subtractDuration(start, Duration.hours(2))
		const tickets = [
			ticket(booked, FlightId.make('1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d'), 'ABC123'),
			ticket(booked, FlightId.make('2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e'), 'DEF456', '554')
		]
		const calls = yield* Queue.unbounded<readonly [string, number]>()
		const context = yield* Layer.build(
			Tracking.layer.pipe(
				Layer.provide(Layer.mock(Flights, {changed: Stream.never, list: Effect.succeed(tickets)})),
				Layer.provide(
					Layer.mock(FlightAware, {
						flights: Option.some(
							Effect.fnUntraced(function* (designator: string, _: DateTime.Utc, now: DateTime.Utc) {
								yield* Queue.offer(calls, [designator, Duration.toSeconds(DateTime.distance(start, now))])
								return FaFlights.make({flights: []})
							})
						)
					})
				),
				Layer.provide(FetchHttpClient.layer),
				Layer.provideMerge(layerMemoryStore)
			)
		)
		// An hour before departure without a gate, each is due every two minutes.
		yield* TestClock.adjust('119 seconds')
		assert.deepStrictEqual(yield* Queue.takeAll(calls), [
			['BA553', 0],
			['BA554', 0]
		])
		yield* Effect.provideContext(
			SqlClient.SqlClient.use(sql => sql`UPDATE lookups SET calls = 999`),
			context
		)
		yield* TestClock.adjust('1 minute')
		assert.deepStrictEqual(yield* Queue.takeAll(calls), [['BA553', 120]])
		yield* TestClock.adjust('4 minutes')
		assert.deepStrictEqual(yield* Queue.takeAll(calls), [
			['BA553', 360],
			['BA554', 360]
		])
		assert.deepStrictEqual(
			yield* Effect.provideContext(
				SqlClient.SqlClient.use(sql => sql`SELECT month, calls FROM lookups ORDER BY month`.values),
				context
			),
			[
				['1970-01', 1000],
				['1970-02', 2]
			]
		)
	}, Effect.scoped)
)
