import {NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {
	Array,
	DateTime,
	Deferred,
	Effect,
	Fiber,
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

import {
	Flight,
	FlightTracking,
	ImportError,
	Place,
	PlaceCode,
	TicketSource,
	TravelTime,
	bareUrlMessage
} from './contract.ts'
import type {BoardEvent, ExtractedFlight, ExtractedFlights, ImportChannel} from './contract.ts'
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
		document: 'reservation',
		flightNumber: number,
		from,
		status: 'confirmed',
		to,
		travellers: []
	} satisfies ExtractedFlight
}

type BookingDocument = ExtractedFlight['document']

// One person's booking for FR 1234, which prints when boarding starts.
function pass(confirmation: string, name: string, seat: string, document: BookingDocument = 'boarding-pass') {
	const boardingPass = document === 'boarding-pass'
	return {
		...flight('1234', 'BGY', 'STN', '2026-11-23T15:30', confirmation),
		boarding: Option.some('2026-11-23T15:00'),
		document,
		travellers: [{boardingGroup: Option.none(), boardingPass, name, seat: Option.some(seat), ticket: Option.none()}]
	} satisfies ExtractedFlight
}

const next = MutableRef.make<Effect.Effect<ExtractedFlights>>(Effect.succeed([]))

// The test sets what the next shared ticket reads as; each test gets its own scratch database.
const flightsLayer = pipe(
	Flights.layer,
	Layer.provide(Layer.mock(Extractor, {read: () => Effect.suspend(() => MutableRef.get(next))})),
	Layer.provide(
		Layer.mock(Places, {
			airport: Effect.fnUntraced(function* (code: string) {
				if (code === 'SLOW') return yield* Effect.never
				return Place.make({
					city: Option.none(),
					code: Option.some(PlaceCode.make(code)),
					latitude: Option.none(),
					longitude: Option.none(),
					name: code,
					timeZone: 'UTC'
				})
			})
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

function submit(text: string, channel: ImportChannel) {
	return Effect.flatMap(Flights, flights =>
		flights.save(USER, Effect.succeed({source: TicketSource.cases.text.make({text})}), channel)
	)
}

function share(document: ExtractedFlights) {
	return Effect.andThen(
		Effect.sync(() => MutableRef.set(next, Effect.succeed(document))),
		submit('ticket', 'share')
	)
}

function timeError(error: unknown) {
	assert.isTrue(Schema.is(ImportError)(error))
	return Schema.decodeUnknownSync(ImportError)(error)
}

it.layer(flightsLayer)(test =>
	test.effect(
		'both the extractor and the airport lookup fit inside the preparation budget',
		Effect.fnUntraced(function* () {
			const flights = yield* Flights
			const started = yield* Deferred.make<void>()
			MutableRef.set(next, Effect.andThen(Deferred.succeed(started, undefined), Effect.never))
			const foreground = yield* Effect.forkScoped(Effect.flip(submit('ticket', 'foreground')))
			yield* Deferred.await(started)
			yield* TestClock.adjust('44 seconds')
			assert.isUndefined(foreground.pollUnsafe())
			yield* TestClock.adjust('1 second')
			assert.strictEqual(timeError(yield* Fiber.join(foreground)).reason, 'preparation-timeout')
			assert.deepStrictEqual(yield* flights.list, [])

			const read = yield* Deferred.make<void>()
			MutableRef.set(
				next,
				pipe(
					Effect.sleep('150 seconds'),
					Effect.andThen(Deferred.succeed(read, undefined)),
					Effect.as([flight('553', 'FCO', 'SLOW', '2026-11-23T15:40', 'BOARD')])
				)
			)
			const shared = yield* Effect.forkScoped(Effect.flip(submit('ticket', 'share')))
			yield* TestClock.adjust('209 seconds')
			yield* Deferred.await(read)
			assert.isUndefined(shared.pollUnsafe())
			yield* TestClock.adjust('1 second')
			assert.strictEqual(timeError(yield* Fiber.join(shared)).reason, 'preparation-timeout')
			assert.deepStrictEqual(yield* flights.list, [])
		})
	)
)

it.layer(flightsLayer)(test =>
	test.effect(
		'a bare link never calls the reader, while one inside booking text imports',
		Effect.fnUntraced(function* () {
			const reads = MutableRef.make(0)
			MutableRef.set(
				next,
				Effect.sync(() => {
					MutableRef.increment(reads)
					return [flight('553', 'FCO', 'LHR', '2026-11-23T15:40', 'BOARD')]
				})
			)
			assert.strictEqual(
				timeError(yield* Effect.flip(submit('  https://example.test/ticket  ', 'foreground'))).message,
				bareUrlMessage
			)
			assert.strictEqual(MutableRef.get(reads), 0)
			assert.strictEqual(
				(yield* submit('Reservation ref BOARD — https://example.test/ticket', 'share')).receipt.inserted.count,
				1
			)
			assert.strictEqual(MutableRef.get(reads), 1)
		})
	)
)

it.layer(flightsLayer)(test =>
	test.effect(
		'any impossible segment prevents a commit, and issues name the original segment and field',
		Effect.fnUntraced(function* () {
			const flights = yield* Flights
			const valid = flight('553', 'FCO', 'LHR', '2026-11-23T15:40', 'BOARD')
			const bad = yield* Effect.flip(
				share([
					valid,
					{...valid, boarding: Option.some('2026-11-23T15:41'), flightNumber: '554'},
					{...valid, arrival: valid.departure, flightNumber: '555'},
					{...valid, departure: '2026-02-30T15:40', flightNumber: '556'}
				])
			)
			assert.deepStrictEqual(
				Array.map(timeError(bad).issues ?? [], issue => [issue.segment, issue.field]),
				[
					[2, 'boarding'],
					[3, 'arrival'],
					[4, 'departure']
				]
			)
			assert.deepStrictEqual(yield* flights.list, [])
			assert.strictEqual((yield* share([{...valid, boarding: Option.some(valid.departure)}])).receipt.inserted.count, 1)
			yield* share([{...valid, departure: '2026-11-23T15:10'}])
			const after = yield* flights.list
			assert.deepStrictEqual(
				Array.map(after, saved => saved.boardingAt),
				[Option.none()]
			)
			assert.deepStrictEqual(
				Array.map(after, saved => DateTime.formatIso(saved.departs)),
				['2026-11-23T15:10:00.000Z']
			)
		})
	)
)

it.layer(flightsLayer)(test =>
	test.effect(
		'the receipt names only affected ids, including recognized and unmatched cancellations',
		Effect.fnUntraced(function* () {
			const booking = pass('ONE', 'Ada Lane', '3A')
			const first = yield* share([booking])
			const [id] = first.receipt.inserted.ids
			if (id === undefined) return assert.fail('The inserted flight had no id.')
			assert.strictEqual(first.receipt.inserted.count, 1)
			assert.deepStrictEqual(
				Array.map(first.upserted, leg => leg.id),
				[id]
			)
			const repeated = yield* share([booking])
			assert.deepStrictEqual(repeated.receipt.unchanged, {count: 1, ids: [id]})
			assert.deepStrictEqual(repeated.upserted, [])
			const moved = yield* share([{...booking, flightNumber: '543'}])
			const [replacement] = moved.upserted
			if (replacement === undefined) return assert.fail('The replacement flight was not written.')
			assert.deepStrictEqual(moved.receipt.removed, {count: 1, ids: [id]})
			const flights = yield* Flights
			const gate = yield* Schema.decodeEffect(FlightTracking)({checkedAt: 1, departureGate: 'B12', state: 'scheduled'})
			yield* flights.replace(
				replacement,
				Flight.make({...Struct.pick(replacement, Struct.keys(Flight.fields)), live: Option.some(gate)})
			)
			const cancellation = {
				...booking,
				boarding: Option.none(),
				departure: '2026-11-23T19:30',
				document: 'cancellation',
				flightNumber: '543',
				status: 'cancelled'
			} as const
			const wrong = yield* share([{...cancellation, confirmation: Option.some('OTHER')}])
			assert.strictEqual(wrong.receipt.unmatchedCancellations, 1)
			assert.strictEqual(wrong.receipt.unchanged.count, 0)
			assert.deepStrictEqual(wrong.receipt.cancelled, [])
			assert.deepStrictEqual(wrong.upserted, [])
			const cancelled = yield* share([cancellation])
			assert.deepStrictEqual(cancelled.receipt.cancelled, [replacement.id])
			assert.deepStrictEqual(cancelled.receipt.updated, {count: 1, ids: [replacement.id]})
			assert.strictEqual(cancelled.receipt.unmatchedCancellations, 0)
			assert.deepStrictEqual(
				Array.map(cancelled.upserted, leg => leg.live),
				[Option.some(gate)]
			)
		})
	)
)

it.layer(flightsLayer)(test =>
	test.effect(
		'a pass needs evidence for the traveller, not a seat or a boarding time',
		Effect.fnUntraced(function* () {
			const ticket = pass('MIX', 'Ada Lane', '3A')
			const [ada] = ticket.travellers
			if (ada === undefined) return assert.fail('Fixture has no traveller.')
			const result = yield* share([
				{
					...ticket,
					boarding: Option.none(),
					travellers: [
						{...ada, seat: Option.none()},
						{...ada, boardingPass: false, name: 'Ali Hart'}
					]
				}
			])
			assert.deepStrictEqual(
				Array.flatMap(result.upserted, leg => Array.map(leg.travellers, person => person.boardingPass)),
				[true, false]
			)
			const boardingPrinted = yield* share([{...ticket, travellers: [{...ada, boardingPass: false, name: 'Ali Hart'}]}])
			assert.isTrue(Array.isReadonlyArrayNonEmpty(boardingPrinted.upserted))
			assert.deepStrictEqual(
				Array.flatMap(boardingPrinted.upserted, leg => Array.map(leg.travellers, person => person.boardingPass)),
				[true, false]
			)
			MutableRef.set(
				next,
				Effect.succeed([
					{
						...ticket,
						boarding: Option.none(),
						confirmation: Option.some('WALLET'),
						flightNumber: '1235',
						travellers: [{...ada, boardingPass: false, seat: Option.none()}]
					}
				])
			)
			const flights = yield* Flights
			const wallet = yield* flights.save(
				USER,
				Effect.succeed({source: TicketSource.cases.text.make({text: 'Wallet pass JSON'}), walletPass: true}),
				'share'
			)
			assert.deepStrictEqual(
				Array.flatMap(wallet.upserted, leg => Array.map(leg.travellers, person => person.boardingPass)),
				[true]
			)
		})
	)
)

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
		'a remembered booking can correct its seat without claiming a same-named traveller from another pass',
		Effect.fnUntraced(function* () {
			const flights = yield* Flights
			function save(text: string, seat: string, document: BookingDocument = 'reservation') {
				MutableRef.set(next, Effect.succeed([pass('SAM123', 'Sam Example', seat, document)]))
				return flights.save(USER, Effect.succeed({source: TicketSource.cases.text.make({text})}), 'foreground')
			}
			const booking = 'Booking SAM123 for Sam Example, seat 12A'
			yield* save(booking, '12A')
			yield* save('Separate boarding pass for Sam Example: 18B, SAM123', '18B', 'boarding-pass')
			yield* save(booking, '14C')
			const revised = yield* save('Booking SAM123 for Sam Example, seat 16D', '16D')
			const saved = yield* flights.list
			assert.deepStrictEqual(
				Array.map(saved[0]?.travellers ?? [], traveller => traveller.seat),
				[Option.some('16D'), Option.some('18B')]
			)
			assert.strictEqual(revised.receipt.updated.count, 1)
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
			const imported = yield* share(ticket)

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
			assert.deepStrictEqual(first.cut, imported.cut)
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
			travellers: [
				{boardingGroup: Option.none(), boardingPass: false, name, seat: Option.some(seat), ticket: Option.none()}
			]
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
