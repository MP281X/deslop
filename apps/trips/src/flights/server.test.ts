import {NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {
	Array,
	Deferred,
	Effect,
	FileSystem,
	Layer,
	MutableRef,
	Option,
	Queue,
	Schema,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {SecureRandom} from 'effect/crypto'
import {Reactivity} from 'effect/reactivity'
// oxlint-disable-next-line @deslop/coding-standards/test-boundaries -- Roll back the service's own writes in its scratch database.
import {SqlClient} from 'effect/sql'
import {TestClock} from 'effect/testing'

import {layerDataStore} from '@deslop/runtime/server/store'
import {UserId} from '@deslop/runtime/shared/auth'

import {Flight, FlightTracking, Place, PlaceCode, TicketSource, TravelTime} from './contract.ts'
import type {BoardEvent, ExtractedFlight, ExtractedFlights} from './contract.ts'
import {Extractor, Flights, Places} from './server.ts'

import {FaFlight} from '#tracking/contract.ts'
import {FlightAware, Tracking} from '#tracking/server.ts'

const USER = UserId.make('github:1')

function flight(number: string, from: string, to: string, departure: string, confirmation: string) {
	return {
		airlineCode: 'BA',
		airlineName: 'British Airways',
		arrival: `${String.slice(0, 11)(departure)}23:00`,
		boarding: Option.none(),
		confirmation: Option.some(confirmation),
		departure,
		flightNumber: number,
		from,
		status: 'confirmed',
		to,
		travellers: []
	} satisfies ExtractedFlight
}

// One person's pass for FR 1234, which prints when boarding starts.
function pass(confirmation: string, name: string, seat: string) {
	return {
		...flight('1234', 'BGY', 'STN', '2026-11-23T15:30', confirmation),
		boarding: Option.some('2026-11-23T15:00'),
		travellers: [{boardingGroup: Option.none(), name, seat: Option.some(seat), ticket: Option.none()}]
	} satisfies ExtractedFlight
}

const next = MutableRef.make<ExtractedFlights>([])

// The test sets what the next shared ticket reads as; each test gets its own scratch database.
const flightsLayer = pipe(
	Flights.layer,
	Layer.provide(Layer.mock(Extractor, {read: () => Effect.sync(() => MutableRef.get(next))})),
	Layer.provide(
		Layer.mock(Places, {
			airport: code =>
				Effect.succeed(
					Place.make({
						city: Option.none(),
						code: Option.some(PlaceCode.make(code)),
						latitude: Option.none(),
						longitude: Option.none(),
						name: code,
						timeZone: 'UTC'
					})
				)
		})
	),
	Layer.provideMerge(
		Layer.unwrap(
			Effect.gen(function* () {
				return layerDataStore(yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped())
			})
		)
	),
	Layer.provide(Layer.merge(NodeServices.layer, SecureRandom.layerWebCrypto))
)

function share(document: ExtractedFlights) {
	MutableRef.set(next, document)
	return Effect.flatMap(Flights, flights => flights.save(USER, TicketSource.cases.text.make({text: 'ticket'})))
}

it.layer(flightsLayer)(test =>
	test.effect(
		'a delete removes only the flight it names',
		Effect.fnUntraced(function* () {
			const flights = yield* Flights
			yield* share([flight('553', 'FCO', 'LHR', '2026-11-19T08:00', 'ONE')])
			const shown = yield* flights.list
			if (!Array.isReadonlyArrayNonEmpty(shown)) return assert.fail('The first ticket was not saved.')
			// Another ticket is shared while the phone still shows the first.
			yield* share([flight('554', 'LHR', 'FCO', '2026-11-19T20:00', 'TWO')])
			yield* flights.remove(Array.headNonEmpty(shown).id)
			assert.deepStrictEqual(
				Array.map(yield* flights.list, saved => saved.number),
				['554']
			)
		})
	)
)

it.layer(flightsLayer)(test =>
	test.effect(
		'only the flight report that matches the stored flight refreshes the list',
		Effect.fnUntraced(function* () {
			const flights = yield* Flights
			yield* share([flight('553', 'FCO', 'LHR', '2026-11-19T08:00', 'ONE')])
			const stored = yield* flights.list
			if (!Array.isReadonlyArrayNonEmpty(stored)) return assert.fail('The ticket was not saved.')
			const before = Array.headNonEmpty(stored)
			function report(departureGate: string) {
				return Flight.make({
					...Struct.pick(before, Struct.keys(Flight.fields)),
					live: Option.some(Schema.decodeSync(FlightTracking)({checkedAt: 1, departureGate, state: 'scheduled'}))
				})
			}
			const after = report('B12')
			const refreshes = MutableRef.make(0)
			const reactivity = yield* Reactivity.Reactivity
			reactivity.registerUnsafe(['flights'], () => {
				MutableRef.increment(refreshes)
			})
			yield* flights.replace(before, after)
			yield* flights.replace(before, report('B13'))
			assert.deepStrictEqual(yield* flights.find(before.id), Option.some(after))
			assert.strictEqual(MutableRef.get(refreshes), 1)
		})
	)
)

it.layer(flightsLayer)(test =>
	test.effect(
		'passes shared for two people fill one flight with both travellers, each under their own reservation',
		Effect.fnUntraced(function* () {
			yield* share([pass('ABC123', 'Matteo Rossi', '14C')])
			yield* share([pass('XYZ789', 'Anna Bianchi', '14D')])
			// The same pass again, as the reader may list a person in one seat twice, changes nothing.
			yield* share([
				{
					...pass('XYZ789', 'Anna Bianchi', '14D'),
					travellers: [
						...pass('XYZ789', 'Anna Bianchi', '14D').travellers,
						...pass('XYZ789', 'Anna Bianchi', '14D').travellers
					]
				}
			])
			assert.deepStrictEqual(
				Array.map(yield* Effect.flatMap(Flights, flights => flights.list), saved => [saved.number, saved.travellers]),
				[
					[
						'1234',
						[
							{
								boardingGroup: Option.none(),
								boardingPass: true,
								confirmation: Option.some('ABC123'),
								name: Option.some('Matteo Rossi'),
								seat: Option.some('14C'),
								status: 'confirmed',
								ticket: Option.none()
							},
							{
								boardingGroup: Option.none(),
								boardingPass: true,
								confirmation: Option.some('XYZ789'),
								name: Option.some('Anna Bianchi'),
								seat: Option.some('14D'),
								status: 'confirmed',
								ticket: Option.none()
							}
						]
					]
				]
			)
		})
	)
)

it.layer(flightsLayer)(test =>
	test.effect(
		'two board readers get the same committed travel and gate, but never rolled-back or unchanged rows',
		Effect.fnUntraced(function* () {
			const flights = yield* Flights
			const sql = yield* SqlClient.SqlClient
			const reactivity = yield* Reactivity.Reactivity
			const refreshes = MutableRef.make(0)
			const airport = PlaceCode.make('FCO')
			const old = TravelTime.make({airport, minutes: 35})
			const nextTime = TravelTime.make({airport, minutes: 57})
			const ticket = [flight('553', 'FCO', 'LHR', '2026-11-23T15:40', 'BOARD')]
			yield* flights.setTravel(old)
			yield* share(ticket)

			const a = yield* Queue.unbounded<BoardEvent>()
			const b = yield* Queue.unbounded<BoardEvent>()
			yield* pipe(
				flights.events,
				Stream.runForEach(event => Queue.offer(a, event)),
				Effect.forkScoped
			)
			const first = yield* Queue.take(a)
			yield* pipe(
				flights.events,
				Stream.runForEach(event => Queue.offer(b, event)),
				Effect.forkScoped
			)
			assert.deepStrictEqual(yield* Queue.take(b), first)
			assert.isTrue(first.reset)
			assert.deepStrictEqual(first.travel.upserted, [old])
			const unsubscribe = reactivity.registerUnsafe(['flights'], () => {
				MutableRef.increment(refreshes)
			})
			yield* Effect.addFinalizer(() => Effect.sync(unsubscribe))

			const saved = Option.getOrUndefined(Array.head(first.flights.upserted))
			if (saved === undefined) return assert.fail('No saved leg in the board.')
			const reported = Flight.make({
				...saved,
				live: Option.some(
					yield* Schema.decodeEffect(FlightTracking)({checkedAt: 1, departureGate: 'B12', state: 'scheduled'})
				)
			})
			yield* pipe(
				flights.setTravel(nextTime),
				Effect.andThen(flights.replace(saved, reported)),
				Effect.andThen(Effect.fail('roll back both changes')),
				sql.withTransaction,
				Effect.flip
			)
			yield* flights.setTravel(old)
			yield* share(ticket)
			assert.strictEqual(MutableRef.get(refreshes), 0)

			yield* sql.withTransaction(
				Effect.all([flights.setTravel(nextTime), flights.replace(saved, reported)], {concurrency: 1})
			)
			const change = yield* Queue.take(a)
			assert.deepStrictEqual(yield* Queue.take(b), change)
			assert.isFalse(change.reset)
			assert.deepStrictEqual(change.travel.upserted, [nextTime])
			assert.deepStrictEqual(change.flights.upserted, [reported])
		})
	)
)

function trackingTicket(name: string, seat: string, confirmation: string) {
	return [
		{
			...flight('553', 'FCO', 'LHR', '1970-01-01T01:40', confirmation),
			travellers: [{boardingGroup: Option.none(), name, seat: Option.some(seat), ticket: Option.none()}]
		}
	]
}

it.layer(flightsLayer)(test =>
	test.effect(
		'a gate reaches the board after another passenger joins the booked flight during the provider check',
		Effect.fnUntraced(function* () {
			const flights = yield* Flights
			const sql = yield* SqlClient.SqlClient
			const calls = MutableRef.make(0)
			const asked = yield* Deferred.make<void>()
			const answer = yield* Schema.decodeEffect(FaFlight)({
				cancelled: false,
				destination: {code_iata: 'LHR'},
				diverted: false,
				fa_flight_id: 'BAW553-fixture',
				gate_origin: 'K9',
				origin: {code_iata: 'FCO'},
				scheduled_out: '1970-01-01T01:40:00Z'
			})
			const provider = Layer.mock(FlightAware, {
				flights: Option.some(
					Effect.fnUntraced(function* () {
						MutableRef.increment(calls)
						yield* Deferred.succeed(asked, undefined)
						return {flights: [answer]}
					})
				),
				operation: Option.none()
			})
			yield* Layer.build(Layer.provide(Tracking.layer, provider))
			const watched = yield* Queue.unbounded<BoardEvent>()
			yield* pipe(
				flights.events,
				Stream.runForEach(event => Queue.offer(watched, event)),
				Effect.forkScoped
			)
			assert.deepStrictEqual((yield* Queue.take(watched)).flights.upserted, [])

			const ada = trackingTicket('Ada Lane', '14C', 'TRACK')
			const ali = trackingTicket('Ali Hart', '14D', 'NEXT')
			yield* pipe(share(ada), Effect.andThen(Effect.fail('roll back the booking')), sql.withTransaction, Effect.flip)
			yield* TestClock.adjust('1 minute')
			assert.strictEqual(MutableRef.get(calls), 0)

			yield* share(ada)
			yield* Deferred.await(asked)
			assert.strictEqual(MutableRef.get(calls), 1)
			assert.deepStrictEqual(
				Array.map((yield* Queue.take(watched)).flights.upserted, leg => leg.live),
				[Option.none()]
			)
			yield* share(ali)
			assert.deepStrictEqual(
				Array.map((yield* Queue.take(watched)).flights.upserted, leg => leg.live),
				[Option.none()]
			)
			yield* TestClock.adjust('6 seconds')
			assert.deepStrictEqual(
				Array.map((yield* Queue.take(watched)).flights.upserted, leg => [
					Option.flatMap(leg.live, live => live.departureGate),
					Array.map(leg.travellers, person => person.seat)
				]),
				[[Option.some('K9'), [Option.some('14C'), Option.some('14D')]]]
			)

			yield* share(ali)
			yield* TestClock.adjust('1 minute')
			assert.strictEqual(MutableRef.get(calls), 1)
			assert.isTrue(Option.isNone(yield* Queue.poll(watched)))
		})
	)
)
