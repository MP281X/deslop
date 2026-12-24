import {NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {
	Array,
	Equal,
	Cause,
	DateTime,
	Deferred,
	Effect,
	Fiber,
	FileSystem,
	Layer,
	MutableRef,
	Option,
	Predicate,
	Queue,
	Schema,
	Stream,
	String,
	Struct
} from 'effect'

import {AiError} from 'effect/ai'
import {SecureRandom} from 'effect/crypto'
import {Zip} from 'effect/encoding'
import {FetchHttpClient} from 'effect/http'
import {Reactivity} from 'effect/reactivity'
// oxlint-disable-next-line @deslop/lint/test-boundaries -- the test rolls back a transaction that spans two service calls.
import {SqlClient} from 'effect/sql'
import {TestClock} from 'effect/testing'

import {AiUnavailableError} from '@deslop/runtime/server/ai'
import {layerDataStore} from '@deslop/runtime/server/store'
import {UserId} from '@deslop/runtime/shared/auth'

import {
	ExtractedFlight,
	Flight,
	FlightTracking,
	FlightExtraction,
	ImportId,
	FlightsError,
	ImportError,
	Place,
	PlaceCode,
	TicketSource,
	bareUrlMessage
} from './contract.ts'
import type {Board, ExtractedFlights} from './contract.ts'
import {Extractor, extractionFailure} from './extractor.ts'
import {BookingSource, importOutage, retryable} from './import.ts'
import {passBooking} from './pkpass.ts'
import {Flights, Places} from './server.ts'

import {FaFlight, FaFlights} from '#tracking/contract.ts'
import {FlightAware} from '#tracking/flightaware.ts'
import {Tracking} from '#tracking/server.ts'

// An airline pass whose issuer typed its flight, its fields on the pass and on one printed field.
const TYPED_PASS = `{
	"boardingPass": {
		"primaryFields": [
			{"key": "from", "label": "Bergamo", "semantics": {"departureAirportCode": "BGY"}, "value": "BGY"},
			{"key": "to", "label": "London Stansted", "semantics": {"destinationAirportCode": "STN"}, "value": "STN"}
		],
		"transitType": "PKTransitTypeAir"
	},
	"description": "Boarding pass",
	"formatVersion": 1,
	"organizationName": "Ryanair",
	"passTypeIdentifier": "pass.com.ryanair.boardingpass",
	"semantics": {
		"airlineCode": "FR",
		"boardingGroup": "PRIORITY",
		"confirmationNumber": "ABC123",
		"duration": 7500,
		"flightNumber": 1234,
		"originalBoardingDate": "2026-11-23T15:00+01:00",
		"originalDepartureDate": "2026-11-23T15:30+01:00",
		"passengerName": {"familyName": "LOVELACE", "givenName": "ADA"},
		"seats": [{"seatNumber": "12A", "seatRow": "12"}]
	}
}`

const USER = UserId.make('github:1')
const PDF = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52])

function flight(number: string, from: string, to: string, departure: string, confirmation: string) {
	return ExtractedFlight.make({
		airlineCode: 'BA',
		airlineName: 'British Airways',
		arrival: `${String.slice(departure, 0, 11)}23:00`,
		boarding: Option.none(),
		boardingGroup: Option.none(),
		confirmation: Option.some(confirmation),
		departure,
		document: 'reservation',
		flightNumber: number,
		from,
		seat: Option.none(),
		status: 'confirmed',
		ticket: Option.none(),
		to
	})
}

// A pass for FR 1234, which prints when boarding starts.
function pass(confirmation: string, seat: string) {
	return ExtractedFlight.make(
		Struct.assign(flight('1234', 'BGY', 'STN', '2026-11-23T15:30', confirmation), {
			boarding: Option.some('2026-11-23T15:00'),
			document: 'boarding-pass' as const,
			seat: Option.some(seat)
		})
	)
}

const next = MutableRef.make<Effect.Effect<ExtractedFlights, FlightsError | ImportError>>(Effect.succeed([]))

// The test sets what the next shared ticket reads as; each test gets its own scratch database.
const flightsLayer = Flights.layer.pipe(
	Layer.provide(
		Layer.mock(Extractor, {
			read: () =>
				Effect.map(
					Effect.suspend(() => MutableRef.get(next)),
					flights => FlightExtraction.make({buses: [], codeOnly: false, flights, trains: []})
				)
		})
	),
	Layer.provide(
		Layer.mock(Places, {
			airport: Effect.fnUntraced(function* (code: string) {
				if (code === 'SLOW') return yield* Effect.never
				if (code === 'DOWN') return yield* importOutage('The airport list could not be read.', 'offline')
				if (code === 'NONE') return yield* FlightsError.make({message: 'Unknown code'})
				return Place.make({
					bay: Option.none(),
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

const shares = MutableRef.make(0)
function newShare() {
	const count = String.padStart(`${MutableRef.incrementAndGet(shares)}`, 12, '0')
	return ImportId.make(`973ef030-7dfb-4ce8-92bf-${count}`)
}

function submit(text: string) {
	return Effect.flatMap(Flights, flights =>
		flights.save(
			USER,
			newShare(),
			Effect.succeed(BookingSource.cases.read.make({source: TicketSource.cases.text.make({text}), walletPass: false}))
		)
	)
}

const newestFile = Effect.flatMap(Flights, flights =>
	Effect.map(Stream.runHead(flights.watch), board => Option.getOrThrow(Array.head(Option.getOrThrow(board).documents)))
)

function share(document: ExtractedFlights) {
	return Effect.andThen(
		Effect.sync(() => MutableRef.set(next, Effect.succeed(document))),
		submit('ticket')
	)
}

function timeError(error: FlightsError | ImportError) {
	if (!Schema.is(ImportError)(error)) return assert.fail('The import did not fail with an ImportError')
	return error
}

it.layer(flightsLayer)(test =>
	test.effect(
		'both the extractor and the airport lookup fit inside the preparation budget',
		Effect.fnUntraced(function* () {
			const flights = yield* Flights
			const started = yield* Deferred.make<void>()
			MutableRef.set(next, Effect.andThen(Deferred.succeed(started, undefined), Effect.never))
			const pending = yield* Effect.forkScoped(Effect.flip(submit('ticket')))
			yield* Deferred.await(started)
			yield* TestClock.adjust('209 seconds')
			assert.isUndefined(pending.pollUnsafe())
			yield* TestClock.adjust('1 second')
			assert.strictEqual(timeError(yield* Fiber.join(pending)).reason, 'preparation-timeout')
			assert.deepStrictEqual(yield* flights.list, [])

			const read = yield* Deferred.make<void>()
			MutableRef.set(
				next,
				Effect.sleep('150 seconds').pipe(
					Effect.andThen(Deferred.succeed(read, undefined)),
					Effect.as([flight('553', 'FCO', 'SLOW', '2026-11-23T15:40', 'BOARD')])
				)
			)
			const shared = yield* Effect.forkScoped(Effect.flip(submit('ticket')))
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
				timeError(yield* Effect.flip(submit('  https://example.test/ticket  '))).message,
				bareUrlMessage
			)
			assert.strictEqual(MutableRef.get(reads), 0)
			yield* submit('Reservation ref BOARD — https://example.test/ticket')
			assert.lengthOf(yield* Effect.flatMap(Flights, Struct.get('list')), 1)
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
					ExtractedFlight.make(Struct.assign(valid, {boarding: Option.some('2026-11-23T15:41'), flightNumber: '554'})),
					ExtractedFlight.make(Struct.assign(valid, {arrival: valid.departure, flightNumber: '555'})),
					ExtractedFlight.make(Struct.assign(valid, {departure: '2026-02-30T15:40', flightNumber: '556'}))
				])
			)
			assert.deepStrictEqual(
				Array.map([...String.matchAll(timeError(bad).message, /Segment \d/gu)], match => match[0]),
				['Segment 2', 'Segment 3', 'Segment 4']
			)
			assert.deepStrictEqual(yield* flights.list, [])
			yield* share([ExtractedFlight.make(Struct.assign(valid, {boarding: Option.some(valid.departure)}))])
			assert.lengthOf(yield* flights.list, 1)
			yield* share([ExtractedFlight.make(Struct.assign(valid, {departure: '2026-11-23T15:10'}))])
			const after = yield* flights.list
			assert.deepStrictEqual(Array.map(after, Struct.get('boardingAt')), [Option.none()])
			assert.deepStrictEqual(
				Array.map(after, saved => DateTime.formatIso(saved.departs)),
				['2026-11-23T15:10:00.000Z']
			)
		})
	)
)

it.layer(flightsLayer)(test =>
	test.effect(
		'a ticket shared again changes nothing, and only a cancellation of another booking is unmatched',
		Effect.fnUntraced(function* () {
			const flights = yield* Flights
			const booking = pass('ONE', '3A')
			yield* share([booking])
			const first = yield* flights.list
			yield* share([booking])
			assert.deepStrictEqual(yield* flights.list, first)
			yield* share([ExtractedFlight.make(Struct.assign(booking, {flightNumber: '543'}))])
			const [replacement, ...others] = yield* flights.list
			if (Predicate.isUndefined(replacement)) return assert.fail('The replacement flight was not written.')
			assert.deepStrictEqual([replacement.number, others], ['543', []])
			const gate = yield* Schema.decodeEffect(FlightTracking)({checkedAt: 1, departureGate: 'B12', state: 'scheduled'})
			const tracked = Flight.make(Struct.assign(replacement, {live: Option.some(gate)}))
			yield* flights.replace(replacement, tracked)
			const cancellation = ExtractedFlight.make(
				Struct.assign(booking, {
					boarding: Option.none(),
					departure: '2026-11-23T19:30',
					document: 'cancellation' as const,
					flightNumber: '543',
					status: 'cancelled' as const
				})
			)
			const wrong = yield* share([
				ExtractedFlight.make(Struct.assign(cancellation, {confirmation: Option.some('OTHER')}))
			])
			assert.strictEqual(wrong.unmatchedCancellations, 1)
			assert.deepStrictEqual(yield* flights.list, [tracked])
			assert.strictEqual((yield* share([cancellation])).unmatchedCancellations, 0)
			assert.deepStrictEqual(
				Array.map(yield* flights.list, leg => [leg.id, leg.reservation.status, leg.live]),
				[[replacement.id, 'cancelled', Option.some(gate)]]
			)
		})
	)
)

it.layer(flightsLayer)(test =>
	test.effect(
		'a document is a boarding pass by its kind or as a Wallet pass, not by a seat or a boarding time',
		Effect.fnUntraced(function* () {
			const flights = yield* Flights
			const passes = yield* Effect.forEach(
				[
					{document: 'boarding-pass' as const, flightNumber: '1', walletPass: false},
					{document: 'reservation' as const, flightNumber: '2', walletPass: false},
					{document: 'reservation' as const, flightNumber: '3', walletPass: true}
				],
				read => {
					const printed = Struct.assign(pass('MIX', '3A'), Struct.pick(read, ['document', 'flightNumber']))
					MutableRef.set(next, Effect.succeed([ExtractedFlight.make(printed)]))
					const source = TicketSource.cases.text.make({text: 'ticket'})
					// Each replaces the one before it, as the same reservation on another flight.
					return Effect.andThen(
						flights.save(
							USER,
							newShare(),
							Effect.succeed(BookingSource.cases.read.make({source, walletPass: read.walletPass}))
						),
						flights.list
					)
				},
				{concurrency: 1}
			)
			assert.deepStrictEqual(
				Array.map(Array.flatten(passes), leg => leg.reservation.boardingPass),
				[true, false, true]
			)
		})
	)
)

it.layer(flightsLayer)(test =>
	test.effect(
		'a typed Wallet pass imports while the AI is down, stored or deflated, and an untyped one still asks it',
		Effect.fnUntraced(function* () {
			const flights = yield* Flights
			const down = FlightsError.make({message: 'The AI is down.'})
			MutableRef.set(next, Effect.fail(down))
			for (const method of ['Store', 'Deflate'] as const) {
				const bytes = yield* Stream.make(Zip.file('pass.json', TYPED_PASS, {method})).pipe(
					Stream.pipeThroughChannel(Zip.encode()),
					Stream.mkUint8Array
				)
				yield* flights.save(USER, newShare(), passBooking(bytes))
				assert.deepStrictEqual(
					Array.map(yield* flights.list, leg => ({
						airline: leg.airline,
						arrives: DateTime.formatIso(leg.arrives),
						departs: DateTime.formatIso(leg.departs),
						from: leg.from.code,
						number: `${leg.airlineCode}${leg.number}`,
						reservation: Struct.pick(leg.reservation, ['boardingGroup', 'boardingPass', 'confirmation', 'seat']),
						to: leg.to.code
					})),
					[
						{
							airline: 'Ryanair',
							arrives: '2026-11-23T16:35:00.000Z',
							departs: '2026-11-23T14:30:00.000Z',
							from: Option.some(PlaceCode.make('BGY')),
							number: 'FR1234',
							reservation: {
								boardingGroup: Option.some('PRIORITY'),
								boardingPass: true,
								confirmation: Option.some('ABC123'),
								seat: Option.some('12A')
							},
							to: Option.some(PlaceCode.make('STN'))
						}
					]
				)
				// The pass itself is the leg's ticket, so Wallet opens it with no connection.
				const files = Option.getOrThrow(yield* Stream.runHead(flights.watch)).documents
				const kept = yield* Effect.forEach(files, file => flights.document(file.id), {concurrency: 1})
				assert.isTrue(
					Array.some(kept, file => file.mime === 'application/vnd.apple.pkpass' && Equal.equals(file.data, bytes))
				)
			}
			const untyped = yield* Stream.make(
				Zip.file('pass.json', '{"boardingPass":{"primaryFields":[{"key":"f","label":"Flight","value":"FR 1234"}]}}')
			).pipe(Stream.pipeThroughChannel(Zip.encode()), Stream.mkUint8Array)
			assert.strictEqual(yield* Effect.flip(flights.save(USER, newShare(), passBooking(untyped))), down)
		})
	)
)

it.layer(flightsLayer)(test =>
	test.effect(
		'a delete removes only the flight it names and its ticket file, and asked again fails and changes nothing',
		Effect.fnUntraced(function* () {
			const flights = yield* Flights
			const file = Effect.fnUntraced(function* (ticket: ExtractedFlight, pdf: Uint8Array) {
				MutableRef.set(next, Effect.succeed([ticket]))
				const source = BookingSource.cases.read.make({source: TicketSource.cases.pdf.make({pdf}), walletPass: false})
				yield* flights.save(USER, newShare(), Effect.succeed(source))
				// The newest file comes first.
				yield* TestClock.adjust('1 second')
				return yield* newestFile
			})
			const first = yield* file(flight('553', 'FCO', 'LHR', '2026-11-19T08:00', 'ONE'), PDF)
			// Another ticket is shared while the phone still shows the first.
			const second = yield* file(flight('554', 'LHR', 'FCO', '2026-11-19T20:00', 'TWO'), new Uint8Array([...PDF, 1]))
			const before = yield* flights.document(second.id)
			yield* flights.remove(first.flightId)
			yield* Effect.flip(flights.remove(first.flightId))
			assert.deepStrictEqual(Array.map(yield* flights.list, Struct.get('number')), ['554'])
			assert.deepStrictEqual(yield* flights.document(second.id), before)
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
				return Flight.make(
					Struct.assign(before, {
						live: Option.some(Schema.decodeSync(FlightTracking)({checkedAt: 1, departureGate, state: 'scheduled'}))
					})
				)
			}
			const after = report('B12')
			const refreshes = MutableRef.make(0)
			;(yield* Reactivity.Reactivity).registerUnsafe(['flights'], () => {
				MutableRef.increment(refreshes)
			})
			yield* flights.replace(before, after)
			yield* flights.replace(before, report('B13'))
			assert.deepStrictEqual(yield* flights.list, [after])
			assert.strictEqual(MutableRef.get(refreshes), 1)
		})
	)
)

it.layer(flightsLayer)(test =>
	test.effect(
		'a reissued pass changes the seat for the same reservation without needing the original text',
		Effect.fnUntraced(function* () {
			const flights = yield* Flights
			function save(text: string, seat: string) {
				MutableRef.set(next, Effect.succeed([pass('SAM123', seat)]))
				return flights.save(
					USER,
					newShare(),
					Effect.succeed(
						BookingSource.cases.read.make({source: TicketSource.cases.text.make({text}), walletPass: false})
					)
				)
			}
			yield* save('Boarding pass SAM123 for Sam Example, seat 12A', '12A')
			yield* save('Sam Example · reissued boarding pass SAM123 · seat 14C', '14C')
			const saved = yield* flights.list
			assert.deepStrictEqual(
				Array.map(saved, leg => leg.reservation.seat),
				[Option.some('14C')]
			)
		})
	)
)

it.layer(flightsLayer)(test =>
	test.effect(
		'two board readers get the same committed documents and gate, but never rolled-back rows',
		Effect.fnUntraced(function* () {
			const flights = yield* Flights
			const sql = yield* SqlClient.SqlClient
			const reactivity = yield* Reactivity.Reactivity
			const refreshes = MutableRef.make(0)
			MutableRef.set(next, Effect.succeed([flight('553', 'FCO', 'LHR', '2026-11-23T15:40', 'BOARD')]))
			yield* flights.save(
				USER,
				newShare(),
				Effect.succeed(
					BookingSource.cases.read.make({source: TicketSource.cases.pdf.make({pdf: PDF}), walletPass: false})
				)
			)
			const doc = yield* newestFile
			const fetched = yield* flights.document(doc.id)
			assert.strictEqual(fetched.mime, 'application/pdf')
			assert.deepStrictEqual(fetched.data, PDF)

			const a = yield* Queue.unbounded<Board>()
			const b = yield* Queue.unbounded<Board>()
			yield* flights.watch.pipe(
				Stream.runForEach(event => Queue.offer(a, event)),
				Effect.forkScoped
			)
			const first = yield* Queue.take(a)
			yield* flights.watch.pipe(
				Stream.runForEach(event => Queue.offer(b, event)),
				Effect.forkScoped
			)
			assert.deepStrictEqual(yield* Queue.take(b), first)
			assert.deepStrictEqual(first.documents, [doc])
			const unsubscribe = reactivity.registerUnsafe(['flights'], () => {
				MutableRef.increment(refreshes)
			})
			yield* Effect.addFinalizer(() => Effect.sync(unsubscribe))

			const saved = Option.getOrUndefined(Array.head(first.flights))
			if (Predicate.isUndefined(saved)) return assert.fail('No saved leg in the board.')
			const reported = Flight.make(
				Struct.assign(saved, {
					live: Option.some(
						yield* Schema.decodeEffect(FlightTracking)({checkedAt: 1, departureGate: 'B12', state: 'scheduled'})
					)
				})
			)
			yield* flights
				.replace(saved, reported)
				.pipe(Effect.andThen(Effect.fail('roll back change')), sql.withTransaction, Effect.flip)
			assert.strictEqual(MutableRef.get(refreshes), 0)

			yield* flights.replace(saved, reported)
			const change = yield* Queue.take(a)
			assert.deepStrictEqual(yield* Queue.take(b), change)
			assert.deepStrictEqual(Array.map(change.flights, Struct.get('live')), [reported.live])

			// Removing the leg also prunes its attached booking document.
			yield* flights.remove(saved.id)
			const gone = yield* Queue.take(a)
			assert.deepStrictEqual(gone.documents, [])
			assert.isTrue(Schema.is(FlightsError)(yield* Effect.flip(flights.document(doc.id))))
		})
	)
)

function trackingTicket(seat: string) {
	return [
		ExtractedFlight.make(
			Struct.assign(flight('553', 'FCO', 'LHR', '1970-01-01T01:40', 'TRACK'), {seat: Option.some(seat)})
		)
	]
}

it.layer(flightsLayer)(test =>
	test.effect(
		'a gate reaches the board after a new ticket changes the seat during the provider check',
		Effect.fnUntraced(function* () {
			const flights = yield* Flights
			const sql = yield* SqlClient.SqlClient
			const calls = MutableRef.make(0)
			const asked = yield* Deferred.make<void>()
			const answered = yield* Deferred.make<void>()
			const answer = yield* Schema.decodeEffect(FaFlight.fromFlightAware)({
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
						yield* Deferred.await(answered)
						return FaFlights.make({flights: [answer]})
					})
				)
			})
			yield* Layer.build(Layer.provide(Tracking.layer, Layer.merge(provider, FetchHttpClient.layer)))
			const watched = yield* Queue.unbounded<Board>()
			yield* flights.watch.pipe(
				Stream.runForEach(event => Queue.offer(watched, event)),
				Effect.forkScoped
			)
			assert.deepStrictEqual((yield* Queue.take(watched)).flights, [])

			const booked = trackingTicket('14C')
			const reseated = trackingTicket('14D')
			yield* share(booked).pipe(Effect.andThen(Effect.fail('roll back the booking')), sql.withTransaction, Effect.flip)
			yield* TestClock.adjust('1 minute')
			assert.strictEqual(MutableRef.get(calls), 0)

			yield* share(booked)
			yield* Deferred.await(asked)
			assert.strictEqual(MutableRef.get(calls), 1)
			assert.deepStrictEqual(Array.map((yield* Queue.take(watched)).flights, Struct.get('live')), [Option.none()])
			yield* share(reseated)
			assert.deepStrictEqual(Array.map((yield* Queue.take(watched)).flights, Struct.get('live')), [Option.none()])
			yield* Deferred.succeed(answered, undefined)
			assert.deepStrictEqual(
				Array.map((yield* Queue.take(watched)).flights, leg => [
					Option.flatMap(leg.live, Struct.get('departureGate')),
					leg.reservation.seat
				]),
				[[Option.some('K9'), Option.some('14D')]]
			)

			yield* share(reseated)
			yield* TestClock.adjust('1 minute')
			assert.strictEqual(MutableRef.get(calls), 1)
		})
	)
)

it.layer(flightsLayer)(test => {
	test.effect(
		'an overnight bus lands the next morning and keeps its bay and line',
		Effect.fnUntraced(function* () {
			const flights = yield* Flights
			const extraction = yield* Schema.decodeEffect(FlightExtraction)({
				buses: [
					{
						arrival: '2026-11-24T05:30',
						confirmation: 'BUS123',
						departure: '2026-11-23T23:15',
						from: {bay: 'B5', city: 'Milano', name: 'Lampugnano', timeZone: 'Europe/Rome'},
						line: 'N542',
						seat: '7C',
						status: 'confirmed',
						to: {city: 'Roma', name: 'Tiburtina', timeZone: 'Europe/Rome'}
					}
				],
				codeOnly: false,
				flights: [],
				trains: []
			})
			yield* flights.save(USER, newShare(), Effect.succeed(BookingSource.cases.typed.make({extraction})))
			const [leg] = yield* flights.list
			if (Predicate.isUndefined(leg)) return assert.fail('Missing overnight bus')
			assert.deepStrictEqual(
				[leg.mode, leg.from.bay, leg.number, DateTime.formatIso(leg.arrives), leg.live],
				['bus', Option.some('B5'), 'N542', '2026-11-24T04:30:00.000Z', Option.none()]
			)
		})
	)
})

it.layer(flightsLayer)(test =>
	test.effect(
		'a share sent twice at once and once more is read once and always gets its first answer',
		Effect.fnUntraced(function* () {
			const flights = yield* Flights
			const booking = pass('ONE', '3A')
			MutableRef.set(
				next,
				Effect.succeed([
					booking,
					ExtractedFlight.make(
						Struct.assign(booking, {
							confirmation: Option.some('OTHER'),
							document: 'cancellation' as const,
							flightNumber: '777',
							status: 'cancelled' as const
						})
					)
				])
			)
			const id = newShare()
			const opened = MutableRef.make(0)
			const send = flights.save(
				USER,
				id,
				Effect.gen(function* () {
					MutableRef.increment(opened)
					yield* Effect.sleep('1 second')
					return BookingSource.cases.read.make({
						source: TicketSource.cases.text.make({text: 'ticket'}),
						walletPass: false
					})
				})
			)
			const both = yield* Effect.forkChild(Effect.all([send, send], {concurrency: 'unbounded'}))
			yield* TestClock.adjust('1 second')
			const answers = [...(yield* Fiber.join(both)), yield* send]
			assert.deepStrictEqual(Array.map(answers, Struct.get('unmatchedCancellations')), [1, 1, 1])
			assert.strictEqual(MutableRef.get(opened), 1)
			assert.lengthOf(yield* flights.list, 1)
		})
	)
)

it.layer(flightsLayer)(test =>
	test.effect(
		"an airport list or AI that could not answer stops the import as worth retrying, while an unknown airport is the ticket's",
		Effect.fnUntraced(function* () {
			const flights = yield* Flights
			const valid = flight('553', 'FCO', 'LHR', '2026-11-23T15:40', 'BOARD')
			const down = timeError(
				yield* Effect.flip(
					share([valid, ExtractedFlight.make(Struct.assign(valid, {flightNumber: '554', to: 'DOWN'}))])
				)
			)
			assert.deepStrictEqual([down.reason, retryable(down)], ['outage', true])
			const unknown = timeError(yield* Effect.flip(share([ExtractedFlight.make(Struct.assign(valid, {to: 'NONE'}))])))
			assert.deepStrictEqual([unknown.reason, retryable(unknown)], ['invalid-segments', false])
			assert.deepStrictEqual(yield* flights.list, [])

			MutableRef.set(next, Effect.fail(importOutage('The AI is busy.', 'rate limited')))
			assert.isTrue(retryable(timeError(yield* Effect.flip(submit('ticket')))))
		})
	)
)

it('reads an AI refusal of the ticket as final and every other AI failure as worth retrying', () => {
	const refused = extractionFailure(
		AiError.make({
			method: 'generateObject',
			module: 'Test',
			reason: AiError.ContentPolicyError.make({description: 'Refused'})
		})
	)
	assert.isTrue(Schema.is(FlightsError)(refused))
	for (const cause of [
		AiError.make({
			method: 'generateObject',
			module: 'Test',
			reason: AiError.InvalidRequestError.make({description: 'Invalid output schema'})
		}),
		AiError.make({method: 'generateObject', module: 'Test', reason: AiError.RateLimitError.make({})}),
		AiError.make({
			method: 'generateObject',
			module: 'Test',
			reason: AiError.InternalProviderError.make({description: 'Overloaded'})
		}),
		AiUnavailableError.make({message: 'Gateway is down.'}),
		new Cause.TimeoutError()
	]) {
		const failure = extractionFailure(cause)
		assert.isTrue(Schema.is(ImportError)(failure) && retryable(failure))
	}
})

it.layer(flightsLayer)(test =>
	test.effect(
		'a train ticket that prints only a coach saves the coach, never a seat',
		Effect.fnUntraced(function* () {
			const flights = yield* Flights
			const extraction = yield* Schema.decodeEffect(FlightExtraction)({
				buses: [],
				codeOnly: false,
				flights: [],
				trains: [
					{
						arrival: '2026-11-23T08:10',
						category: 'FR',
						coach: ' 7 ',
						confirmation: 'PNR123',
						departure: '2026-11-23T06:00',
						from: {city: 'Milano', code: 'MI', name: 'Milano Centrale'},
						operator: 'Trenitalia',
						status: 'confirmed',
						to: {city: 'Roma', code: 'RM', name: 'Roma Termini'},
						trainNumber: '9505'
					}
				]
			})
			yield* flights.save(USER, newShare(), Effect.succeed(BookingSource.cases.typed.make({extraction})))
			assert.deepStrictEqual(
				Array.map(yield* flights.list, leg => [leg.reservation.coach, leg.reservation.seat]),
				[[Option.some('7'), Option.none()]]
			)
		})
	)
)
