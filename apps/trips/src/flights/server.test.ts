import {NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {
	Array,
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
	Struct,
	pipe
} from 'effect'

import {AiError} from 'effect/ai'
import {SecureRandom} from 'effect/crypto'
import {Zip} from 'effect/encoding'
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
	FlightChanges,
	FlightTracking,
	FlightExtraction,
	ImportId,
	FlightsError,
	ImportError,
	Place,
	PlaceCode,
	TicketSource,
	Traveller,
	bareUrlMessage,
	UndoneShare
} from './contract.ts'
import type {BoardEvent, ExtractedFlights} from './contract.ts'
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

function flight(number: string, from: string, to: string, departure: string, confirmation: string) {
	return ExtractedFlight.make({
		airlineCode: 'BA',
		airlineName: 'British Airways',
		arrival: `${String.slice(departure, 0, 11)}23:00`,
		boarding: Option.none(),
		confirmation: Option.some(confirmation),
		departure,
		document: 'reservation',
		flightNumber: number,
		from,
		status: 'confirmed',
		to,
		travellers: []
	})
}

// One person's pass for FR 1234, which prints when boarding starts.
function pass(confirmation: string, name: string, seat: string) {
	return ExtractedFlight.make(
		Struct.assign(flight('1234', 'BGY', 'STN', '2026-11-23T15:30', confirmation), {
			boarding: Option.some('2026-11-23T15:00'),
			document: 'boarding-pass' as const,
			travellers: [
				{boardingGroup: Option.none(), boardingPass: true, name, seat: Option.some(seat), ticket: Option.none()}
			]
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

function submit(text: string) {
	return Effect.flatMap(Flights, flights =>
		flights.save(
			USER,
			Effect.succeed(BookingSource.cases.read.make({source: TicketSource.cases.text.make({text}), walletPass: false}))
		)
	)
}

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
			assert.strictEqual(
				(yield* submit('Reservation ref BOARD — https://example.test/ticket')).receipt.inserted.count,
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
					ExtractedFlight.make(Struct.assign(valid, {boarding: Option.some('2026-11-23T15:41'), flightNumber: '554'})),
					ExtractedFlight.make(Struct.assign(valid, {arrival: valid.departure, flightNumber: '555'})),
					ExtractedFlight.make(Struct.assign(valid, {departure: '2026-02-30T15:40', flightNumber: '556'}))
				])
			)
			assert.deepStrictEqual(
				pipe(
					timeError(bad).issues,
					Option.getOrElse(Array.empty),
					Array.map(issue => [issue.segment, issue.field])
				),
				[
					[2, 'boarding'],
					[3, 'arrival'],
					[4, 'departure']
				]
			)
			assert.deepStrictEqual(yield* flights.list, [])
			assert.strictEqual(
				(yield* share([ExtractedFlight.make(Struct.assign(valid, {boarding: Option.some(valid.departure)}))])).receipt
					.inserted.count,
				1
			)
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
		'a deleted train leaves every read at once, and comes back whole at its Undo, however many devices deleted it',
		Effect.fnUntraced(function* () {
			const flights = yield* Flights
			const [id] = (yield* share([pass('ONE', 'Ada Lane', '3A')])).receipt.inserted.ids
			if (Predicate.isUndefined(id)) return assert.fail('The inserted flight had no id.')
			const before = yield* flights.list

			assert.isTrue(yield* flights.remove(id))
			assert.deepStrictEqual([yield* flights.list, yield* flights.findMany([id])], [[], []])
			assert.isTrue(Option.isNone(yield* flights.find(id)))
			yield* TestClock.adjust('20 seconds')
			assert.isTrue(yield* flights.remove(id))
			yield* TestClock.adjust('29 seconds')
			assert.isTrue(yield* flights.restore(id))
			assert.deepStrictEqual(yield* flights.list, before)
			// Restored in time, the sweep it was due for leaves it.
			yield* TestClock.adjust('5 minutes')
			assert.deepStrictEqual(yield* flights.list, before)

			yield* flights.remove(id)
			yield* TestClock.adjust('31 seconds')
			assert.deepStrictEqual([yield* flights.remove(id), yield* flights.restore(id)], [false, false])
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
			if (Predicate.isUndefined(id)) return assert.fail('The inserted flight had no id.')
			assert.strictEqual(first.receipt.inserted.count, 1)
			assert.deepStrictEqual(Array.map(first.upserted, Struct.get('id')), [id])
			const repeated = yield* share([booking])
			assert.deepStrictEqual(repeated.receipt.unchanged, FlightChanges.make({count: 1, ids: [id]}))
			assert.deepStrictEqual(repeated.upserted, [])
			const moved = yield* share([ExtractedFlight.make(Struct.assign(booking, {flightNumber: '543'}))])
			const [replacement] = moved.upserted
			if (Predicate.isUndefined(replacement)) return assert.fail('The replacement flight was not written.')
			assert.deepStrictEqual(moved.receipt.removed, FlightChanges.make({count: 1, ids: [id]}))
			const flights = yield* Flights
			const gate = yield* Schema.decodeEffect(FlightTracking)({checkedAt: 1, departureGate: 'B12', state: 'scheduled'})
			yield* flights.replace(
				replacement,
				Flight.make({...Struct.pick(replacement, Struct.keys(Flight.fields)), live: Option.some(gate)})
			)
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
			assert.strictEqual(wrong.receipt.unmatchedCancellations, 1)
			assert.strictEqual(wrong.receipt.unchanged.count, 0)
			assert.deepStrictEqual(wrong.receipt.cancelled, [])
			assert.deepStrictEqual(wrong.upserted, [])
			const cancelled = yield* share([cancellation])
			assert.deepStrictEqual(cancelled.receipt.cancelled, [replacement.id])
			assert.deepStrictEqual(cancelled.receipt.updated, FlightChanges.make({count: 1, ids: [replacement.id]}))
			assert.strictEqual(cancelled.receipt.unmatchedCancellations, 0)
			assert.deepStrictEqual(Array.map(cancelled.upserted, Struct.get('live')), [Option.some(gate)])
		})
	)
)

it.layer(flightsLayer)(test =>
	test.effect(
		'a pass needs evidence for the traveller, not a seat or a boarding time',
		Effect.fnUntraced(function* () {
			const ticket = pass('MIX', 'Ada Lane', '3A')
			const [ada] = ticket.travellers
			if (Predicate.isUndefined(ada)) return assert.fail('Fixture has no traveller.')
			const result = yield* share([
				ExtractedFlight.make(
					Struct.assign(ticket, {
						boarding: Option.none(),
						travellers: [
							{...ada, seat: Option.none()},
							{...ada, boardingPass: false, name: 'Ali Hart'}
						]
					})
				)
			])
			assert.deepStrictEqual(
				Array.flatMap(result.upserted, leg => Array.map(leg.travellers, Struct.get('boardingPass'))),
				[true, false]
			)
			const boardingPrinted = yield* share([
				ExtractedFlight.make(Struct.assign(ticket, {travellers: [{...ada, boardingPass: false, name: 'Ali Hart'}]}))
			])
			assert.isTrue(Array.isReadonlyArrayNonEmpty(boardingPrinted.upserted))
			assert.deepStrictEqual(
				Array.flatMap(boardingPrinted.upserted, leg => Array.map(leg.travellers, Struct.get('boardingPass'))),
				[true, false]
			)
			MutableRef.set(
				next,
				Effect.succeed([
					ExtractedFlight.make(
						Struct.assign(ticket, {
							boarding: Option.none(),
							confirmation: Option.some('WALLET'),
							flightNumber: '1235',
							travellers: [{...ada, boardingPass: false, seat: Option.none()}]
						})
					)
				])
			)

			const wallet = yield* (yield* Flights).save(
				USER,
				Effect.succeed(
					BookingSource.cases.read.make({
						source: TicketSource.cases.text.make({text: 'Wallet pass JSON'}),
						walletPass: true
					})
				)
			)
			assert.deepStrictEqual(
				Array.flatMap(wallet.upserted, leg => Array.map(leg.travellers, Struct.get('boardingPass'))),
				[true]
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
				const saved = yield* flights.save(USER, passBooking(bytes))
				assert.deepStrictEqual(
					Array.map(saved.upserted, leg => ({
						airline: leg.airline,
						arrives: DateTime.formatIso(leg.arrives),
						departs: DateTime.formatIso(leg.departs),
						from: leg.from.code,
						number: `${leg.airlineCode}${leg.number}`,
						to: leg.to.code,
						travellers: Array.map(
							leg.travellers,
							Struct.pick(['boardingGroup', 'boardingPass', 'confirmation', 'name', 'seat'])
						)
					})),
					method === 'Store'
						? [
								{
									airline: 'Ryanair',
									arrives: '2026-11-23T16:35:00.000Z',
									departs: '2026-11-23T14:30:00.000Z',
									from: Option.some(PlaceCode.make('BGY')),
									number: 'FR1234',
									to: Option.some(PlaceCode.make('STN')),
									travellers: [
										{
											boardingGroup: Option.some('PRIORITY'),
											boardingPass: true,
											confirmation: Option.some('ABC123'),
											name: Option.some('Ada Lovelace'),
											seat: Option.some('12A')
										}
									]
								}
							]
						: []
				)
				// The deflated copy of the same pass reads as the flight already saved.
				assert.strictEqual(saved.receipt.unchanged.count, method === 'Store' ? 0 : 1)
				// The pass itself is the leg's ticket, so Wallet opens it with no connection.
				const kept = yield* flights.document(Option.getOrThrow(Array.head(saved.documents)).id)
				assert.deepStrictEqual([kept.mime, kept.data], ['application/vnd.apple.pkpass', bytes])
			}
			const untyped = yield* Stream.make(
				Zip.file('pass.json', '{"boardingPass":{"primaryFields":[{"key":"f","label":"Flight","value":"FR 1234"}]}}')
			).pipe(Stream.pipeThroughChannel(Zip.encode()), Stream.mkUint8Array)
			assert.strictEqual(yield* Effect.flip(flights.save(USER, passBooking(untyped))), down)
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
			assert.deepStrictEqual(Array.map(yield* flights.list, Struct.get('number')), ['554'])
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
			;(yield* Reactivity.Reactivity).registerUnsafe(['flights'], () => {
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
				ExtractedFlight.make(
					Struct.assign(pass('XYZ789', 'Anna Bianchi', '14D'), {
						travellers: [
							...pass('XYZ789', 'Anna Bianchi', '14D').travellers,
							...pass('XYZ789', 'Anna Bianchi', '14D').travellers
						]
					})
				)
			])
			assert.deepStrictEqual(
				Array.map(yield* Effect.flatMap(Flights, flights => flights.list), saved => [saved.number, saved.travellers]),
				[
					[
						'1234',
						[
							Traveller.make({
								boardingGroup: Option.none(),
								boardingPass: true,
								coach: Option.none(),
								confirmation: Option.some('ABC123'),
								name: Option.some('Matteo Rossi'),
								seat: Option.some('14C'),
								status: 'confirmed',
								ticket: Option.none()
							}),
							Traveller.make({
								boardingGroup: Option.none(),
								boardingPass: true,
								coach: Option.none(),
								confirmation: Option.some('XYZ789'),
								name: Option.some('Anna Bianchi'),
								seat: Option.some('14D'),
								status: 'confirmed',
								ticket: Option.none()
							})
						]
					]
				]
			)
		})
	)
)

it.layer(flightsLayer)(test =>
	test.effect(
		'a reissued pass changes the seat for the same name and reservation without needing the original text',
		Effect.fnUntraced(function* () {
			const flights = yield* Flights
			function save(text: string, seat: string) {
				MutableRef.set(next, Effect.succeed([pass('SAM123', 'Sam Example', seat)]))
				return flights.save(
					USER,
					Effect.succeed(
						BookingSource.cases.read.make({source: TicketSource.cases.text.make({text}), walletPass: false})
					)
				)
			}
			yield* save('Boarding pass SAM123 for Sam Example, seat 12A', '12A')
			const revised = yield* save('Sam Example · reissued boarding pass SAM123 · seat 14C', '14C')
			const saved = yield* flights.list
			assert.deepStrictEqual(Array.map(saved[0]?.travellers ?? [], Struct.get('seat')), [Option.some('14C')])
			assert.strictEqual(revised.receipt.updated.count, 1)
		})
	)
)

it.layer(flightsLayer)(test =>
	test.effect(
		'two board readers get the same committed documents and gate, but never rolled-back or unchanged rows',
		Effect.fnUntraced(function* () {
			const flights = yield* Flights
			const sql = yield* SqlClient.SqlClient
			const reactivity = yield* Reactivity.Reactivity
			const refreshes = MutableRef.make(0)
			const ticket = [flight('553', 'FCO', 'LHR', '2026-11-23T15:40', 'BOARD')]
			const pdf = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52])
			MutableRef.set(next, Effect.succeed(ticket))
			const imported = yield* flights.save(
				USER,
				Effect.succeed(BookingSource.cases.read.make({source: TicketSource.cases.pdf.make({pdf}), walletPass: false}))
			)
			assert.lengthOf(imported.documents, 1)
			const doc = Option.getOrThrow(Array.head(imported.documents))
			const fetched = yield* flights.document(doc.id)
			assert.strictEqual(fetched.mime, 'application/pdf')
			assert.deepStrictEqual(fetched.data, pdf)

			const a = yield* Queue.unbounded<BoardEvent>()
			const b = yield* Queue.unbounded<BoardEvent>()
			yield* flights.events.pipe(
				Stream.runForEach(event => Queue.offer(a, event)),
				Effect.forkScoped
			)
			const first = yield* Queue.take(a)
			yield* flights.events.pipe(
				Stream.runForEach(event => Queue.offer(b, event)),
				Effect.forkScoped
			)
			assert.deepStrictEqual(yield* Queue.take(b), first)
			assert.isTrue(first.reset)
			assert.deepStrictEqual(first.cut, imported.cut)
			assert.deepStrictEqual(first.documents.upserted, [doc])
			const unsubscribe = reactivity.registerUnsafe(['flights'], () => {
				MutableRef.increment(refreshes)
			})
			yield* Effect.addFinalizer(() => Effect.sync(unsubscribe))

			const saved = Option.getOrUndefined(Array.head(first.flights.upserted))
			if (Predicate.isUndefined(saved)) return assert.fail('No saved leg in the board.')
			const reported = Flight.make({
				...saved,
				live: Option.some(
					yield* Schema.decodeEffect(FlightTracking)({checkedAt: 1, departureGate: 'B12', state: 'scheduled'})
				)
			})
			yield* flights
				.replace(saved, reported)
				.pipe(Effect.andThen(Effect.fail('roll back change')), sql.withTransaction, Effect.flip)
			yield* share(ticket)
			assert.strictEqual(MutableRef.get(refreshes), 0)

			yield* flights.replace(saved, reported)
			const change = yield* Queue.take(a)
			assert.deepStrictEqual(yield* Queue.take(b), change)
			assert.isFalse(change.reset)
			assert.deepStrictEqual(change.flights.upserted, [Struct.pick(reported, Struct.keys(Flight.fields))])

			// Removing the leg also prunes its attached booking document.
			assert.isTrue(yield* flights.remove(saved.id))
			const gone = yield* Queue.take(a)
			assert.deepStrictEqual(gone.documents.removed, [doc])
			assert.isTrue(Schema.is(FlightsError)(yield* Effect.flip(flights.document(doc.id))))
		})
	)
)

function trackingTicket(name: string, seat: string, confirmation: string) {
	return [
		ExtractedFlight.make(
			Struct.assign(flight('553', 'FCO', 'LHR', '1970-01-01T01:40', confirmation), {
				travellers: [
					{boardingGroup: Option.none(), boardingPass: false, name, seat: Option.some(seat), ticket: Option.none()}
				]
			})
		)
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
						return FaFlights.make({flights: [answer]})
					})
				)
			})
			yield* Layer.build(Layer.provide(Tracking.layer, provider))
			const watched = yield* Queue.unbounded<BoardEvent>()
			yield* flights.events.pipe(
				Stream.runForEach(event => Queue.offer(watched, event)),
				Effect.forkScoped
			)
			assert.deepStrictEqual((yield* Queue.take(watched)).flights.upserted, [])

			const ada = trackingTicket('Ada Lane', '14C', 'TRACK')
			const ali = trackingTicket('Ali Hart', '14D', 'NEXT')
			yield* share(ada).pipe(Effect.andThen(Effect.fail('roll back the booking')), sql.withTransaction, Effect.flip)
			yield* TestClock.adjust('1 minute')
			assert.strictEqual(MutableRef.get(calls), 0)

			yield* share(ada)
			yield* Deferred.await(asked)
			assert.strictEqual(MutableRef.get(calls), 1)
			assert.deepStrictEqual(Array.map((yield* Queue.take(watched)).flights.upserted, Struct.get('live')), [
				Option.none()
			])
			yield* share(ali)
			assert.deepStrictEqual(Array.map((yield* Queue.take(watched)).flights.upserted, Struct.get('live')), [
				Option.none()
			])
			yield* TestClock.adjust('6 seconds')
			assert.deepStrictEqual(
				Array.map((yield* Queue.take(watched)).flights.upserted, leg => [
					Option.flatMap(leg.live, Struct.get('departureGate')),
					Array.map(leg.travellers, Struct.get('seat'))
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

it.layer(flightsLayer)(test => {
	test.effect(
		'replays a committed overnight FlixBus import only for the same UUID, owner and bytes',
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
						status: 'confirmed',
						to: {city: 'Roma', name: 'Tiburtina', timeZone: 'Europe/Rome'},
						travellers: [{name: 'Ada Lane', seat: '7C'}]
					}
				],
				codeOnly: false,
				flights: [],
				trains: []
			})
			const identity = {
				bytes: new TextEncoder().encode('ticket'),
				id: ImportId.make('973ef030-7dfb-4ce8-92bf-63dba46b0980'),
				type: 'text/plain'
			}
			const saved = yield* flights.save(
				USER,
				Effect.succeed(BookingSource.cases.typed.make({extraction})),
				Option.some(identity)
			)
			const replay = yield* flights.save(USER, Effect.die('duplicate extraction'), Option.some(identity))
			assert.deepStrictEqual(replay.receipt, saved.receipt)
			assert.deepStrictEqual(replay.cut, saved.cut)
			assert.deepStrictEqual(replay.upserted, [])
			const [leg] = yield* flights.list
			if (Predicate.isUndefined(leg)) return assert.fail('Missing overnight bus')
			assert.deepStrictEqual(
				[leg.mode, leg.from.bay, leg.number, DateTime.formatIso(leg.arrives), leg.live],
				['bus', Option.some('B5'), 'N542', '2026-11-24T04:30:00.000Z', Option.none()]
			)
			const clash = yield* Effect.flip(
				flights.save(
					USER,
					Effect.die('must refuse'),
					Option.some({...identity, bytes: new TextEncoder().encode('other')})
				)
			)
			assert.isTrue(Schema.is(FlightsError)(clash))
			const wrongOwner = yield* Effect.flip(
				flights.save(UserId.make('github:2'), Effect.die('must refuse'), Option.some(identity))
			)
			assert.isTrue(Schema.is(FlightsError)(wrongOwner))
		})
	)
})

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
						confirmation: 'PNR123',
						departure: '2026-11-23T06:00',
						from: {city: 'Milano', code: 'MI', name: 'Milano Centrale'},
						operator: 'Trenitalia',
						status: 'confirmed',
						to: {city: 'Roma', code: 'RM', name: 'Roma Termini'},
						trainNumber: '9505',
						travellers: [{coach: ' 7 ', name: 'Ada Lane'}]
					}
				]
			})
			yield* flights.save(USER, Effect.succeed(BookingSource.cases.typed.make({extraction})))
			const travellers = Array.flatMap(yield* flights.list, Struct.get('travellers'))
			assert.deepStrictEqual(
				Array.map(travellers, held => [held.coach, held.seat]),
				[[Option.some('7'), Option.none()]]
			)
		})
	)
)

// A text share sent under this id, as the share sheet sends it.
function sentAs(id: string) {
	return Option.some({bytes: new TextEncoder().encode(id), id: ImportId.make(id), type: 'text/plain'})
}

it.layer(flightsLayer)(test =>
	test.effect(
		'undo takes back what a share added, stops a reading underway and refuses a share undone before it arrived',
		Effect.fnUntraced(function* () {
			const flights = yield* Flights
			const ticket = Effect.succeed(
				BookingSource.cases.read.make({source: TicketSource.cases.text.make({text: 'ticket'}), walletPass: false})
			)
			const kept = '0d6f1b52-7a43-4c1e-9b0a-6a1f2e3d4c01'
			const added = '0d6f1b52-7a43-4c1e-9b0a-6a1f2e3d4c02'
			MutableRef.set(next, Effect.succeed([flight('553', 'FCO', 'LHR', '2026-11-23T15:40', 'KEEP')]))
			yield* flights.save(USER, ticket, sentAs(kept))
			MutableRef.set(next, Effect.succeed([flight('900', 'LHR', 'JFK', '2026-11-24T09:00', 'UNDO')]))
			assert.strictEqual((yield* flights.save(USER, ticket, sentAs(added))).receipt.inserted.count, 1)
			assert.isTrue(
				Schema.is(FlightsError)(yield* Effect.flip(flights.undo(UserId.make('github:2'), [ImportId.make(added)])))
			)
			assert.deepStrictEqual(yield* flights.undo(USER, [ImportId.make(added)]), UndoneShare.make({kept: 0, removed: 1}))
			// A late resend replays its receipt and adds nothing back.
			yield* flights.save(USER, Effect.die('must not read'), sentAs(added))
			assert.deepStrictEqual(Array.map(yield* flights.list, Struct.get('number')), ['553'])

			const reading = '0d6f1b52-7a43-4c1e-9b0a-6a1f2e3d4c03'
			const started = yield* Deferred.make<void>()
			MutableRef.set(next, Effect.andThen(Deferred.succeed(started, undefined), Effect.never))
			const pending = yield* Effect.forkScoped(Effect.flip(flights.save(USER, ticket, sentAs(reading))))
			yield* Deferred.await(started)
			assert.deepStrictEqual(
				yield* flights.undo(USER, [ImportId.make(reading)]),
				UndoneShare.make({kept: 0, removed: 0})
			)
			assert.isTrue(Schema.is(FlightsError)(yield* Fiber.join(pending)))

			const early = '0d6f1b52-7a43-4c1e-9b0a-6a1f2e3d4c04'
			yield* flights.undo(USER, [ImportId.make(early)])
			assert.isTrue(
				Schema.is(FlightsError)(yield* Effect.flip(flights.save(USER, Effect.die('must not read'), sentAs(early))))
			)
			assert.deepStrictEqual(Array.map(yield* flights.list, Struct.get('number')), ['553'])
		})
	)
)

function pdfTicket(name: string) {
	return Effect.succeed(
		BookingSource.cases.read.make({
			source: TicketSource.cases.pdf.make({pdf: new TextEncoder().encode(name)}),
			walletPass: false
		})
	)
}

it.layer(flightsLayer)(test =>
	test.effect(
		'undo leaves what another share landed on, goes whole with the last of them and takes off a file it only added',
		Effect.fnUntraced(function* () {
			const flights = yield* Flights
			const first = ImportId.make('0d6f1b52-7a43-4c1e-9b0a-6a1f2e3d4c11')
			const second = ImportId.make('0d6f1b52-7a43-4c1e-9b0a-6a1f2e3d4c12')
			const files = Effect.map(Stream.runHead(flights.watch), board => Option.getOrThrow(board).documents.length)
			MutableRef.set(next, Effect.succeed([flight('553', 'FCO', 'LHR', '2026-11-23T15:40', 'JOIN')]))
			yield* flights.save(USER, pdfTicket('one'), sentAs(first))
			yield* flights.save(USER, pdfTicket('two'), sentAs(second))
			assert.strictEqual(yield* files, 2)
			// The first share added the flight, but the second one is on it too.
			assert.deepStrictEqual(yield* flights.undo(USER, [first]), UndoneShare.make({kept: 1, removed: 0}))
			assert.strictEqual((yield* flights.list).length, 1)
			// With the second gone too nobody shared it any more, so it goes whole, whichever is undone first.
			assert.deepStrictEqual(yield* flights.undo(USER, [second]), UndoneShare.make({kept: 0, removed: 1}))
			assert.deepStrictEqual([(yield* flights.list).length, yield* files], [0, 0])
			// On a flight nobody's undo reaches, a share takes off only the file it brought.
			yield* flights.save(USER, pdfTicket('zero'), Option.none())
			// A file two shares brought stays for the other one.
			const [third, fourth] = [
				ImportId.make('0d6f1b52-7a43-4c1e-9b0a-6a1f2e3d4c13'),
				ImportId.make('0d6f1b52-7a43-4c1e-9b0a-6a1f2e3d4c14')
			]
			yield* flights.save(USER, pdfTicket('three'), sentAs(third))
			yield* flights.save(USER, pdfTicket('three'), sentAs(fourth))
			yield* flights.undo(USER, [third])
			assert.strictEqual(yield* files, 2)
			yield* flights.undo(USER, [fourth])
			assert.deepStrictEqual([(yield* flights.list).length, yield* files], [1, 1])
		})
	)
)

it.layer(flightsLayer)(test =>
	test.effect(
		'a ticket shared after its train was deleted stands on its own and ends the Undo, which brings back nothing withdrawn or replaced',
		Effect.fnUntraced(function* () {
			const flights = yield* Flights
			const shared = Effect.fnUntraced(function* (id: string, booking: ExtractedFlight, file: string) {
				MutableRef.set(next, Effect.succeed([booking]))
				return yield* flights.save(USER, pdfTicket(file), sentAs(id))
			})
			const names = Effect.map(
				flights.list,
				Array.map(leg => Array.getSomes(Array.map(leg.travellers, Struct.get('name'))))
			)
			const first = '0d6f1b52-7a43-4c1e-9b0a-6a1f2e3d4c21'
			const second = '0d6f1b52-7a43-4c1e-9b0a-6a1f2e3d4c22'
			const [ada] = (yield* shared(first, pass('ONE', 'Ada Lane', '3A'), 'ada')).linked
			if (Predicate.isUndefined(ada)) return assert.fail('The ticket was not linked.')

			yield* flights.remove(ada.flightId)
			const ben = yield* shared(second, pass('TWO', 'Ben Moss', '4C'), 'ben')
			assert.strictEqual(ben.receipt.inserted.count, 1)
			// Nobody deleted comes back with it, nor the deleted ticket's file.
			assert.deepStrictEqual(yield* names, [['Ben Moss']])
			assert.isTrue(Schema.is(FlightsError)(yield* Effect.flip(flights.document(ada.documentId))))

			assert.isFalse(yield* flights.restore(ada.flightId))
			assert.deepStrictEqual(
				yield* flights.undo(USER, [ImportId.make(second)]),
				UndoneShare.make({kept: 0, removed: 1})
			)
			assert.deepStrictEqual(yield* names, [])

			// So does a rebooking off the deleted train, also with its way back deleted too.
			const [booked, back] = (yield* share([
				pass('ONE', 'Ada Lane', '3A'),
				ExtractedFlight.make(
					Struct.assign(pass('ONE', 'Ada Lane', '3A'), {
						boarding: Option.none(),
						departure: '2026-11-23T20:30',
						flightNumber: '4321',
						from: 'STN',
						to: 'BGY'
					})
				)
			])).upserted
			if (Predicate.isUndefined(booked) || Predicate.isUndefined(back)) return assert.fail('The trains were not saved.')
			yield* flights.remove(back.id)
			yield* flights.remove(booked.id)
			const [rebooked] = (yield* share([
				ExtractedFlight.make(Struct.assign(pass('ONE', 'Ada Lane', '3A'), {flightNumber: '543'}))
			])).upserted
			if (Predicate.isUndefined(rebooked)) return assert.fail('The rebooking was not saved.')
			assert.isFalse(yield* flights.restore(booked.id))
			yield* flights.remove(rebooked.id)
			// Another day's ticket leaves it alone.
			yield* share([flight('900', 'LHR', 'JFK', '2026-12-24T09:00', 'ELSE')])
			assert.isTrue(yield* flights.restore(rebooked.id))
		})
	)
)

it.layer(flightsLayer)(test =>
	test.effect(
		'a train every share of was withdrawn goes whole, in whichever order, also while deleted',
		Effect.fnUntraced(function* () {
			const flights = yield* Flights
			const trains = [
				{
					ada: '0d6f1b52-7a43-4c1e-9b0a-6a1f2e3d4c31',
					ben: '0d6f1b52-7a43-4c1e-9b0a-6a1f2e3d4c32',
					benFirst: false,
					deleted: false
				},
				{
					ada: '0d6f1b52-7a43-4c1e-9b0a-6a1f2e3d4c33',
					ben: '0d6f1b52-7a43-4c1e-9b0a-6a1f2e3d4c34',
					benFirst: false,
					deleted: true
				},
				{
					ada: '0d6f1b52-7a43-4c1e-9b0a-6a1f2e3d4c35',
					ben: '0d6f1b52-7a43-4c1e-9b0a-6a1f2e3d4c36',
					benFirst: true,
					deleted: true
				}
			]
			for (const train of trains) {
				MutableRef.set(next, Effect.succeed([pass('ONE', 'Ada Lane', '3A')]))
				yield* flights.save(USER, pdfTicket(train.ada), sentAs(train.ada))
				MutableRef.set(next, Effect.succeed([pass('TWO', 'Ben Moss', '4C')]))
				yield* flights.save(USER, pdfTicket(train.ben), sentAs(train.ben))
				const [saved] = yield* flights.list
				if (Predicate.isUndefined(saved)) return assert.fail('The train was not saved.')
				if (train.deleted) yield* flights.remove(saved.id)
				const [first, second] = train.benFirst ? [train.ben, train.ada] : [train.ada, train.ben]
				// What the first brought stays with the other share, and says so.
				assert.deepStrictEqual(
					yield* flights.undo(USER, [ImportId.make(first)]),
					UndoneShare.make({kept: 1, removed: 0})
				)
				yield* flights.undo(USER, [ImportId.make(second)])
				assert.isFalse(yield* flights.restore(saved.id))
				assert.deepStrictEqual(yield* flights.list, [])
			}
		})
	)
)
