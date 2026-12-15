import {NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {
	Array,
	DateTime,
	Deferred,
	Duration,
	Effect,
	FileSystem,
	HashSet,
	Layer,
	MutableRef,
	Option,
	Queue,
	Schema,
	Stream,
	Struct
} from 'effect'

import {TestClock} from 'effect/testing'

import {layerDataStore, layerMemoryStore} from '@deslop/runtime/server/store'

import {FaFlight, FaFlights} from './contract.ts'
import {FlightAware} from './flightaware.ts'
import {Tracking} from './server.ts'

import {Board, FlightId, Flight, Place, Traveller} from '#flights/contract.ts'
import {Flights} from '#flights/server.ts'

// One traveller's ticket three hours out.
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
		to: Schema.decodeSync(Place)({code: 'LHR', name: 'Heathrow', timeZone: 'Europe/London'}),
		travellers: [
			Traveller.make({
				boardingGroup: Option.none(),
				boardingPass: false,
				coach: Option.none(),
				confirmation: Option.some(confirmation),
				name: Option.none(),
				seat: Option.none(),
				status: 'confirmed',
				ticket: Option.none()
			})
		]
	})
}

it.layer(NodeServices.layer)(test =>
	test.effect(
		'two tickets on one flight share its lookup',
		Effect.fnUntraced(function* () {
			yield* TestClock.adjust('15 days')
			const now = yield* DateTime.now
			const tickets: Flight[] = [
				ticket(now, FlightId.make('1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d'), 'ABC123'),
				ticket(now, FlightId.make('2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e'), 'DEF456')
			]
			const operation = yield* Schema.decodeEffect(FaFlight.fromFlightAware)({
				cancelled: false,
				destination: {code_iata: 'LHR'},
				diverted: false,
				estimated_out: DateTime.formatIso(DateTime.addDuration(now, Duration.hours(3))),
				fa_flight_id: 'BAW553-1761600000-schedule-0001',
				gate_origin: 'B12',
				origin: {code_iata: 'FCO'},
				scheduled_out: DateTime.formatIso(DateTime.addDuration(now, Duration.hours(3)))
			})
			const lookups = MutableRef.make(0)
			const asked = yield* Deferred.make<void>()
			const replaced = yield* Queue.unbounded<Flight>()
			// The round that starts with the service finds both tickets due.
			yield* Layer.build(
				Tracking.layer.pipe(
					Layer.provide(
						Layer.mock(Flights, {
							findMany: ids => {
								const wanted = HashSet.fromIterable(ids)
								return Effect.succeed(Array.filter(tickets, flight => HashSet.has(wanted, flight.id)))
							},
							replace: (_, after) => Queue.offer(replaced, after),
							watch: Stream.concat(Stream.make(Board.make({documents: [], flights: tickets})), Stream.never)
						})
					),
					Layer.provide(
						Layer.mock(FlightAware, {
							flights: Option.some(
								Effect.fnUntraced(function* () {
									MutableRef.increment(lookups)
									yield* Deferred.succeed(asked, undefined)
									return FaFlights.make({flights: [operation]})
								})
							)
						})
					),
					Layer.provide(layerDataStore(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()))
				)
			)
			// The lookup holds FlightAware's six-second gap before either report is saved.
			yield* Deferred.await(asked)
			yield* TestClock.adjust('6 seconds')
			const reports = yield* Queue.takeBetween(replaced, 2, 2)
			assert.strictEqual(MutableRef.get(lookups), 1)
			assert.deepStrictEqual(
				Array.map(reports, flight => [flight.id, Option.flatMap(flight.live, Struct.get('departureGate'))]),
				Array.map(tickets, flight => [flight.id, Option.some('B12')])
			)
		}, Effect.scoped)
	)
)

it.effect(
	'keeps queued lookups through another due round and paces the next attempt from admission',
	Effect.fnUntraced(function* () {
		const booked = DateTime.subtractDuration(yield* DateTime.now, Duration.hours(2))
		const tickets = [
			ticket(booked, FlightId.make('1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d'), 'ABC123'),
			ticket(booked, FlightId.make('2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e'), 'DEF456', '554')
		]
		const ready = yield* Deferred.make<void>()
		const calls = yield* Queue.unbounded<readonly [string, number, number]>()
		yield* Layer.build(
			Tracking.layer.pipe(
				Layer.provide(
					Layer.mock(Flights, {
						findMany: ids => {
							const wanted = HashSet.fromIterable(ids)
							return Effect.as(
								Deferred.await(ready),
								Array.filter(tickets, flight => HashSet.has(wanted, flight.id))
							)
						},
						watch: Stream.concat(Stream.make(Board.make({documents: [], flights: tickets})), Stream.never)
					})
				),
				Layer.provide(
					Layer.mock(FlightAware, {
						flights: Option.some(
							Effect.fnUntraced(function* (designator: string, _: DateTime.Utc, now: DateTime.Utc) {
								yield* Queue.offer(calls, [
									designator,
									DateTime.toEpochMillis(now),
									DateTime.toEpochMillis(yield* DateTime.now)
								])
								return FaFlights.make({flights: []})
							})
						)
					})
				),
				Layer.provide(layerMemoryStore)
			)
		)
		// Both are due every two minutes. The first turn still holds the second in line at the two-minute tick.
		yield* TestClock.adjust('125 seconds')
		yield* Deferred.succeed(ready, undefined)
		yield* TestClock.adjust('40 seconds')
		assert.strictEqual(yield* Queue.size(calls), 4)
		assert.deepStrictEqual(yield* Queue.takeAll(calls), [
			['BA553', 0, 125_000],
			['BA554', 0, 131_000],
			['BA553', 150_000, 150_000],
			['BA554', 150_000, 156_000]
		])
	}, Effect.scoped)
)
