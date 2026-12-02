import {NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {
	Array,
	Context,
	DateTime,
	Deferred,
	Duration,
	Effect,
	Fiber,
	FileSystem,
	Layer,
	MutableRef,
	Number,
	Option,
	Order,
	Queue,
	Record,
	Ref,
	Schema,
	Stream,
	Struct,
	pipe
} from 'effect'

import {TestClock} from 'effect/testing'

import {layerDataStore} from '@deslop/runtime/server/store'

import {FaFlight} from './contract.ts'
import {FlightAware, makeInboundReads} from './flightaware.ts'
import {Tracking} from './server.ts'
import {flightTracking} from './status.ts'

import {FlightId, Flight, Place, ProviderFlightId} from '#flights/contract.ts'
import {Flights} from '#flights/server.ts'

it.effect(
	'inbound answers expire after half an hour and only the 300 most recently used answers stay, without displacing reads in flight',
	Effect.fnUntraced(function* () {
		const start = yield* DateTime.now
		const waiting = ProviderFlightId.make('waiting')
		const release = yield* Deferred.make<void>()
		const calls = yield* Ref.make(Array.empty<ProviderFlightId>())
		const answer = Option.some(Duration.minutes(20))
		const inbounds = yield* makeInboundReads(
			Effect.fnUntraced(function* (id: ProviderFlightId) {
				yield* Ref.update(calls, Array.append(id))
				if (id === waiting) yield* Deferred.await(release)
				return answer
			})
		)
		const first = yield* Effect.forkChild(inbounds.get(waiting, start), {startImmediately: true})
		const ids = Array.map(Array.range(1, 301), n => ProviderFlightId.make(`inbound-${n}`))
		yield* Effect.forEach(ids, id => inbounds.get(id, start), {concurrency: 1, discard: true})
		assert.strictEqual(yield* inbounds.sweep(start), 300)

		const oldest = Array.headNonEmpty(ids)
		const newest = Array.lastNonEmpty(ids)
		yield* inbounds.get(oldest, start)
		assert.deepStrictEqual(yield* Ref.get(calls), [waiting, ...ids, oldest])

		yield* TestClock.adjust('29 minutes')
		assert.deepStrictEqual(yield* inbounds.get(newest, yield* DateTime.now), answer)
		assert.deepStrictEqual(yield* Ref.get(calls), [waiting, ...ids, oldest])
		yield* TestClock.adjust('1 minute')
		assert.strictEqual(yield* inbounds.sweep(yield* DateTime.now), 0)

		const shared = yield* Effect.forkChild(inbounds.get(waiting, yield* DateTime.now), {startImmediately: true})
		yield* Deferred.succeed(release, undefined)
		assert.deepStrictEqual(yield* Fiber.join(first), answer)
		assert.deepStrictEqual(yield* Fiber.join(shared), answer)
		assert.deepStrictEqual(yield* Ref.get(calls), [waiting, ...ids, oldest])
		assert.strictEqual(yield* inbounds.sweep(yield* DateTime.now), 0)
	})
)

it.effect(
	'a check queued across expiry reuses the answer that was fresh when it started',
	Effect.fnUntraced(function* () {
		const id = ProviderFlightId.make('inbound')
		const calls = yield* Ref.make(0)
		const inbounds = yield* makeInboundReads(() =>
			pipe(
				calls,
				Ref.updateAndGet(count => count + 1),
				Effect.map(count => Option.some(Duration.minutes(count)))
			)
		)
		yield* inbounds.get(id, yield* DateTime.now)

		yield* TestClock.adjust('29 minutes')
		const admittedAt = yield* DateTime.now
		const ready = yield* Deferred.make<void>()
		const queued = yield* pipe(
			ready,
			Deferred.await,
			Effect.andThen(inbounds.get(id, admittedAt)),
			Effect.forkChild({startImmediately: true})
		)
		yield* TestClock.adjust('2 minutes')
		assert.strictEqual(yield* inbounds.sweep(admittedAt), 1)
		yield* Deferred.succeed(ready, undefined)
		assert.deepStrictEqual(yield* Fiber.join(queued), Option.some(Duration.minutes(1)))
		assert.strictEqual(yield* Ref.get(calls), 1)
		assert.strictEqual(yield* inbounds.sweep(yield* DateTime.now), 0)
		assert.deepStrictEqual(yield* inbounds.get(id, yield* DateTime.now), Option.some(Duration.minutes(2)))
	})
)

// One traveller's ticket for BA 553, three hours out.
function ticket(now: DateTime.Utc, id: FlightId, confirmation: string) {
	return Flight.make({
		airline: 'British Airways',
		airlineCode: 'BA',
		arrives: DateTime.addDuration(now, Duration.hours(5.5)),
		boardingAt: Option.none(),
		departs: DateTime.addDuration(now, Duration.hours(3)),
		from: Schema.decodeSync(Place)({code: 'FCO', name: 'Fiumicino', timeZone: 'Europe/Rome'}),
		id,
		live: Option.none(),
		number: '553',
		to: Schema.decodeSync(Place)({code: 'LHR', name: 'Heathrow', timeZone: 'Europe/London'}),
		travellers: [
			{
				boardingGroup: Option.none(),
				boardingPass: false,
				confirmation: Option.some(confirmation),
				name: Option.none(),
				seat: Option.none(),
				status: 'confirmed',
				ticket: Option.none()
			}
		]
	})
}

it.layer(NodeServices.layer)(test =>
	test.effect(
		'two on-time tickets share their flight and inbound lookups, even when the inbound gap runs past the request deadline',
		Effect.fnUntraced(function* () {
			yield* TestClock.adjust('15 days')
			const now = yield* DateTime.now
			const tickets: Flight[] = [
				ticket(now, FlightId.make('1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d'), 'ABC123'),
				ticket(now, FlightId.make('2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e'), 'DEF456')
			]
			const operation = yield* Schema.decodeEffect(FaFlight)({
				cancelled: false,
				destination: {code_iata: 'LHR'},
				diverted: false,
				estimated_out: DateTime.formatIso(DateTime.addDuration(now, Duration.hours(3))),
				fa_flight_id: 'BAW553-1761600000-schedule-0001',
				gate_origin: 'B12',
				inbound_fa_flight_id: 'BAW552-1761590000-schedule-0001',
				origin: {code_iata: 'FCO'},
				scheduled_out: DateTime.formatIso(DateTime.addDuration(now, Duration.hours(3)))
			})
			const inbound = yield* Schema.decodeEffect(FaFlight)({
				actual_off: DateTime.formatIso(now),
				cancelled: false,
				destination: {code_iata: 'FCO'},
				diverted: false,
				estimated_in: DateTime.formatIso(DateTime.addDuration(now, Duration.minutes(160))),
				fa_flight_id: 'BAW552-1761590000-schedule-0001',
				origin: {code_iata: 'LHR'},
				scheduled_in: DateTime.formatIso(DateTime.addDuration(now, Duration.minutes(110)))
			})
			const lookups = MutableRef.make(0)
			const asked = yield* Deferred.make<void>()
			const askedInbound = yield* Deferred.make<void>()
			const replaced = yield* Queue.unbounded<Flight>()
			// The round that starts with the service finds both tickets due.
			yield* Layer.build(
				pipe(
					Tracking.layer,
					Layer.provide(
						Layer.mock(Flights, {
							find: id => Effect.succeed(Array.findFirst(tickets, flight => flight.id === id)),
							replace: (_, after) => Queue.offer(replaced, after),
							watch: Stream.concat(Stream.make({flights: tickets, travel: []}), Stream.never)
						})
					),
					Layer.provide(
						Layer.mock(FlightAware, {
							flights: Option.some(
								Effect.fnUntraced(function* () {
									MutableRef.increment(lookups)
									yield* Deferred.succeed(asked, undefined)
									return {flights: [operation]}
								})
							),
							operation: Option.some(
								Effect.fnUntraced(function* () {
									MutableRef.increment(lookups)
									yield* Deferred.succeed(askedInbound, undefined)
									yield* Effect.sleep('15 seconds')
									return {flights: [inbound]}
								})
							)
						})
					),
					Layer.provide(layerDataStore(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()))
				)
			)
			// Each lookup holds FlightAware's six-second gap: the flight's, then its inbound plane's, before either report is saved.
			yield* Deferred.await(asked)
			yield* TestClock.adjust('6 seconds')
			yield* Deferred.await(askedInbound)
			yield* TestClock.adjust('15 seconds')
			yield* TestClock.adjust('6 seconds')
			const reports = yield* Queue.takeBetween(replaced, 2, 2)
			assert.strictEqual(MutableRef.get(lookups), 2)
			assert.deepStrictEqual(
				Array.map(reports, flight => [
					flight.id,
					Option.flatMap(flight.live, Struct.get('departureGate')),
					pipe(flight.live, Option.flatMap(Struct.get('inboundDelay')), Option.map(Duration.toMinutes))
				]),
				Array.map(tickets, flight => [flight.id, Option.some('B12'), Option.some(50)])
			)
		}, Effect.scoped)
	)
)

// FlightAware's report of BA `number` twenty minutes late, waiting for the same plane flying in.
function lateReport(now: DateTime.Utc, number: string) {
	return Schema.decodeEffect(FaFlight)({
		cancelled: false,
		destination: {code_iata: 'LHR'},
		diverted: false,
		estimated_out: DateTime.formatIso(DateTime.addDuration(now, Duration.minutes(200))),
		fa_flight_id: `BAW${number}-1761600000-schedule-0001`,
		inbound_fa_flight_id: 'BAW552-1761590000-schedule-0001',
		origin: {code_iata: 'FCO'},
		scheduled_out: DateTime.formatIso(DateTime.addDuration(now, Duration.hours(3)))
	})
}

it.layer(NodeServices.layer)(test =>
	test.effect(
		'two late flights waiting for the same plane ask about it once',
		Effect.fnUntraced(function* () {
			yield* TestClock.adjust('15 days')
			const now = yield* DateTime.now
			const first = ticket(now, FlightId.make('1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d'), 'ABC123')
			const second = Flight.make({
				...Struct.pick(
					ticket(now, FlightId.make('2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e'), 'DEF456'),
					Struct.keys(Flight.fields)
				),
				number: '557'
			})
			const reports: Readonly<Record<string, FaFlight>> = {
				BA553: yield* lateReport(now, '553'),
				BA557: yield* lateReport(now, '557')
			}
			const inbound = yield* Schema.decodeEffect(FaFlight)({
				cancelled: false,
				diverted: false,
				estimated_in: DateTime.formatIso(DateTime.addDuration(now, Duration.minutes(160))),
				fa_flight_id: 'BAW552-1761590000-schedule-0001',
				scheduled_in: DateTime.formatIso(DateTime.addDuration(now, Duration.minutes(110)))
			})
			const asked = MutableRef.make(Array.empty<string>())
			function reply(id: string, flights: readonly FaFlight[]) {
				return Effect.sync(() => {
					MutableRef.update(asked, Array.append(id))
					return {flights}
				})
			}
			const replaced = yield* Queue.unbounded<Flight>()
			yield* Layer.build(
				pipe(
					Tracking.layer,
					Layer.provide(
						Layer.mock(Flights, {
							find: id => Effect.succeed(Array.findFirst([first, second], flight => flight.id === id)),
							replace: (_, after) => Queue.offer(replaced, after),
							watch: Stream.concat(Stream.make({flights: [first, second], travel: []}), Stream.never)
						})
					),
					Layer.provide(
						Layer.mock(FlightAware, {
							flights: Option.some((designator: string) =>
								reply(designator, Option.toArray(Record.get(reports, designator)))
							),
							operation: Option.some((id: string) => reply(id, [inbound]))
						})
					),
					Layer.provide(layerDataStore(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()))
				)
			)
			// Both checks start together, so both flights' inbound reads queue behind FlightAware's gap.
			const saved = yield* pipe(replaced, Queue.takeBetween(2, 2), Effect.forkChild)
			yield* Effect.forEach(Array.range(1, 6), () => TestClock.adjust('6 seconds'), {concurrency: 1, discard: true})
			const flights = yield* Fiber.join(saved)
			assert.deepStrictEqual(Array.sort(MutableRef.get(asked), Order.String), [
				'BA553',
				'BA557',
				'BAW552-1761590000-schedule-0001'
			])
			assert.deepStrictEqual(
				Array.map(flights, flight =>
					pipe(flight.live, Option.flatMap(Struct.get('inboundDelay')), Option.map(Duration.toMinutes))
				),
				[Option.some(50), Option.some(50)]
			)
		}, Effect.scoped)
	)
)

it.layer(NodeServices.layer)(test =>
	test.effect(
		'a manual check shares admission, saving the booked gate without an inbound lookup above monthly pace',
		Effect.fnUntraced(function* () {
			const now = yield* DateTime.now
			const booking = ticket(now, FlightId.make('1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d'), 'ABC123')
			const report = {...(yield* lateReport(now, booking.number)), gate_origin: Option.some('B12')}
			const first = Flight.make({
				...Struct.pick(booking, Struct.keys(Flight.fields)),
				live: Option.some(flightTracking({...report, gate_origin: Option.some('A9')}, now, Option.none()))
			})
			const booked = yield* Ref.make(first)
			const calls = yield* Ref.make(0)
			const started = yield* Deferred.make<void>()
			const missing = yield* Deferred.make<void>()
			const answer = yield* Deferred.make<void>()

			const tracking = Context.get(
				yield* Layer.build(
					pipe(
						Tracking.layer,
						Layer.provide(
							Layer.mock(Flights, {
								find: id =>
									Effect.map(
										Ref.get(booked),
										Option.liftPredicate(flight => flight.id === id)
									),
								list: Effect.map(Ref.get(booked), Array.of),
								replace: (_, after) => Ref.set(booked, after),
								watch: Stream.concat(Stream.make({flights: [first], travel: []}), Stream.never)
							})
						),
						Layer.provide(
							Layer.mock(FlightAware, {
								flights: Option.some(
									Effect.fnUntraced(function* () {
										if ((yield* Ref.updateAndGet(calls, Number.increment)) > 1) {
											yield* Deferred.succeed(missing, undefined)
											return {flights: []}
										}
										yield* Deferred.succeed(started, undefined)
										yield* Deferred.await(answer)
										return {flights: [report]}
									})
								),
								operation: Option.some(() => Effect.die('Above pace, only the booked flight can spend a lookup.'))
							})
						),
						Layer.provide(layerDataStore(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()))
					)
				),
				Tracking
			)
			yield* TestClock.adjust('1 second')
			assert.strictEqual(yield* Ref.get(calls), 0)
			const checking = yield* Effect.forkChild(tracking.refresh(booking.id), {startImmediately: true})
			yield* Deferred.await(started)
			assert.strictEqual(yield* tracking.refresh(booking.id), 'busy')
			assert.strictEqual(yield* Ref.get(calls), 1)
			yield* Deferred.succeed(answer, undefined)
			yield* TestClock.adjust('6 seconds')
			assert.strictEqual(yield* Fiber.join(checking), 'checked')
			assert.deepStrictEqual(
				Option.flatMap((yield* Ref.get(booked)).live, live => live.departureGate),
				Option.some('B12')
			)
			const empty = yield* Effect.forkChild(tracking.refresh(booking.id), {startImmediately: true})
			yield* Deferred.await(missing)
			yield* TestClock.adjust('6 seconds')
			assert.strictEqual(yield* Fiber.join(empty), 'empty')
			assert.strictEqual(yield* tracking.refresh(FlightId.make('2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e')), 'notTracked')
			assert.strictEqual(yield* Ref.get(calls), 2)
		}, Effect.scoped)
	)
)
