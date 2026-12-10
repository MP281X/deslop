import {
	Array,
	Cause,
	Context,
	DateTime,
	Duration,
	Effect,
	Equal,
	Exit,
	Function,
	Layer,
	MutableRef,
	Option,
	Record,
	Redacted,
	Result,
	Schedule,
	Schema,
	Stream,
	String,
	Struct,
	flow,
	pipe
} from 'effect'

import {SecureRandom} from 'effect/crypto'
import {HttpClient, HttpClientRequest, HttpClientResponse} from 'effect/http'
import {Reactivity} from 'effect/reactivity'
import type {SqlError} from 'effect/sql'
import {Migrator, SqlClient, SqlModel, SqlSchema} from 'effect/sql'

import type {UserId} from '@deslop/runtime/shared/auth'
import {fetchDecoded} from '@deslop/runtime/shared/fetch'
import {withOutcome} from '@deslop/runtime/shared/spans'

import {boardEvents} from './board.ts'
import {mergeBooking} from './bookings.ts'
import {
	Airport,
	type Board,
	type BoardCut,
	BookingDocument,
	type BookingImport,
	DocumentId,
	FlightDocument,
	FlightDocumentLink,
	StoredDocument,
	type ImportChannel,
	FlightId,
	Flight,
	FlightsError,
	ImportError,
	PlaceCode,
	type Place
} from './contract.ts'
import {Extractor} from './extractor.ts'
import {prepare} from './import.ts'
import type {BookingSource, TicketAttachment} from './import.ts'
import {migrations} from './migrations.ts'
import {SavedFlight, publicFlight} from './saved.ts'
import {byDeparture} from './shared.ts'

import {trackingIdentity} from '#tracking/status.ts'

export class Places extends Context.Service<
	Places,
	{readonly airport: (code: string) => Effect.Effect<Place, FlightsError>}
>()('@deslop/trips/flights/server/Places') {
	static readonly layer = Layer.effect(
		this,
		Effect.gen(function* () {
			// Only a save reads the open airport dataset with its zone and coordinates, and a save already needs the network, so it is fetched again rather than stored: once per start, then monthly.
			const index = yield* Effect.cachedWithTTL(
				fetchDecoded(
					HttpClientRequest.get('https://raw.githubusercontent.com/mwgg/Airports/master/airports.json'),
					response =>
						Effect.flatMap(
							HttpClientResponse.filterStatusOk(response),
							HttpClientResponse.schemaBodyJson(Schema.Record(Schema.String, Schema.Unknown))
						),
					'60 seconds'
				).pipe(
					Effect.provideService(HttpClient.TracerPropagationEnabled, false),
					Effect.provideContext(yield* Effect.context<HttpClient.HttpClient>()),
					Effect.retry({
						schedule: Schedule.exponential('2 seconds'),
						times: 2,
						while: error => Cause.isTimeoutError(error) || HttpClient.isTransientError(error)
					}),
					Effect.map(
						flow(
							Record.values,
							Array.filterMap(entry => {
								const airport = Option.getOrUndefined(Schema.decodeUnknownOption(Airport)(entry))
								if (airport === undefined || !String.isNonEmpty(airport.iata) || !String.isNonEmpty(airport.tz)) {
									return Result.failVoid
								}
								return Result.succeed([airport.iata, airport] as const)
							}),
							Record.fromEntries
						)
					)
				),
				exit => Exit.match(exit, {onFailure: () => Duration.zero, onSuccess: () => Duration.days(30)})
			)

			return Places.of({
				airport: Effect.fn('Places.airport')(function* (code) {
					const airport = yield* pipe(
						yield* Effect.mapError(index, cause =>
							FlightsError.make({cause: Option.some(cause), message: 'The airport list could not be read.'})
						),
						Record.get(PlaceCode.make(String.toUpperCase(String.trim(code)))),
						Effect.fromOption,
						Effect.mapError(() => FlightsError.make({cause: Option.none(), message: `Unknown airport code ${code}.`}))
					)
					return {
						city: Option.some(airport.city),
						code: Option.some(airport.iata),
						latitude: Option.some(airport.lat),
						longitude: Option.some(airport.lon),
						name: airport.name,
						timeZone: airport.tz
					} satisfies Place
				})
			})
		})
	)
}

declare module 'effect/reactivity/Reactivity' {
	interface Keys {
		readonly flights: never
	}
}

function asStorageFlightsError(cause: SqlError.SqlError | Schema.SchemaError) {
	return FlightsError.make({cause: Option.some(cause), message: 'The trips storage failed.'})
}

const asFlightsError = Effect.mapError(asStorageFlightsError)

export class Flights extends Context.Service<Flights>()('@deslop/trips/flights/server/Flights', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const places = yield* Places
		const extractor = yield* Extractor
		const random = yield* SecureRandom.SecureRandom
		// Writes tell this Reactivity of their commits, so callers need none of their own.
		const reactivity = yield* Reactivity.Reactivity
		const epoch = yield* random.uuidV4()
		const revision = MutableRef.make(0)
		function cut() {
			return {epoch, revision: MutableRef.get(revision)} satisfies BoardCut
		}
		// Stamp writes while SQL serializes them. Rollbacks can leave gaps, but only committed writes publish.
		const publish = Effect.andThen(
			Effect.sync(() => MutableRef.increment(revision)),
			sql.afterCommit(Effect.sync(() => reactivity.invalidateUnsafe(['flights'])))
		)

		const flights = yield* SqlModel.makeRepository(SavedFlight, {
			idColumn: 'id',
			spanPrefix: 'Flights',
			tableName: Flight.table
		})

		// Soonest first, live delays included, as the phone lists them.
		const listAll = Effect.map(
			SqlSchema.findAll({
				Request: Schema.Void,
				Result: SavedFlight,
				execute: () => sql`SELECT * FROM ${sql(Flight.table)}`
			})(),
			Array.sort(byDeparture)
		)

		const find = SqlSchema.findOneOption({
			Request: FlightId,
			Result: SavedFlight,
			execute: id => sql`SELECT * FROM ${sql(Flight.table)} WHERE id = ${id}`
		})

		const listDocuments = SqlSchema.findAll({
			Request: Schema.Void,
			Result: FlightDocument,
			execute: () => sql`
				SELECT fd.flightId, d.id, d.mime
				FROM ${sql(FlightDocumentLink.table)} AS fd
				JOIN ${sql(StoredDocument.table)} AS d ON d.id = fd.documentId
				ORDER BY d.addedAt DESC, d.id
			`
		})
		const findDocument = SqlSchema.findOneOption({
			Request: DocumentId,
			Result: BookingDocument,
			execute: id => sql`SELECT id, mime, data FROM ${sql(StoredDocument.table)} WHERE id = ${id}`
		})
		function deleteFlightDocuments(flightId: FlightId) {
			return sql`DELETE FROM ${sql(FlightDocumentLink.table)} WHERE flightId = ${flightId}`
		}
		const pruneDocuments = sql`
			DELETE FROM ${sql(StoredDocument.table)} WHERE id NOT IN (SELECT documentId FROM ${sql(FlightDocumentLink.table)})
		`
		const saveAttachment = Effect.fnUntraced(function* (
			attachment: Option.Option<TicketAttachment>,
			linkedIds: readonly FlightId[]
		) {
			if (Option.isNone(attachment) || Array.isReadonlyArrayEmpty(linkedIds)) {
				return Array.empty<FlightDocument>()
			}
			const file = attachment.value
			const id = DocumentId.make(yield* random.uuidV4())
			const addedAt = DateTime.toEpochMillis(yield* DateTime.now)
			yield* sql`INSERT INTO ${sql(StoredDocument.table)} (id, mime, data, addedAt) VALUES (${id}, ${file.mime}, ${file.data}, ${addedAt})`
			yield* Effect.forEach(
				linkedIds,
				flightId =>
					sql`INSERT OR IGNORE INTO ${sql(FlightDocumentLink.table)} (flightId, documentId) VALUES (${flightId}, ${id})`,
				{concurrency: 1, discard: true}
			)
			return Array.map(linkedIds, flightId => ({flightId, id, mime: file.mime}) satisfies FlightDocument)
		})

		const board = sql.withTransaction(
			Effect.gen(function* () {
				const rows = yield* listAll
				const documents = yield* listDocuments()
				return {cut: cut(), documents, flights: Array.map(rows, publicFlight)} satisfies Board & {cut: BoardCut}
			})
		)
		const watch = yield* sql
			.reactive(['flights'], board)
			.pipe(
				Stream.mapError(asStorageFlightsError),
				Stream.withSpan('Flights.watch', {attributes: {'rpc.stream': true}}),
				Stream.share({capacity: 1, replay: 1, strategy: 'sliding'})
			)

		// Every segment merges into the flights as they are inside the caller's write transaction, so two saves never lose each other's merge; a flight a rebooking left with nobody on it goes.
		const merge = Effect.fnUntraced(function* (
			incoming: readonly SavedFlight[],
			attachment: Option.Option<TicketAttachment>
		) {
			const current = yield* listAll
			const stored = Record.fromIterableBy(current, flight => flight.id)
			const merged = mergeBooking(current, incoming)
			const kept = Record.fromIterableBy(merged.flights, flight => flight.id)
			const removed = Array.filter(current, flight => !Record.has(kept, flight.id))
			const writes = Array.filter(merged.flights, flight => !Equal.equals(stored[flight.id], flight))

			yield* Effect.forEach(
				removed,
				flight => Effect.andThen(deleteFlightDocuments(flight.id), flights.delete(flight.id)),
				{concurrency: 1, discard: true}
			)
			if (Array.isReadonlyArrayNonEmpty(removed)) yield* pruneDocuments
			yield* Effect.forEach(
				writes,
				flight => (Record.has(stored, flight.id) ? flights.updateVoid(flight) : flights.insertVoid(flight)),
				{concurrency: 1, discard: true}
			)
			const savedDocuments = yield* saveAttachment(
				attachment,
				Array.filter(Array.dedupe(merged.touched), id => Record.has(kept, id))
			)
			const changed = pipe(
				writes,
				Array.map(publicFlight),
				Array.filter(flight => {
					const before = stored[flight.id]
					return before === undefined || !Equal.equals(publicFlight(before), flight)
				})
			)
			if (
				Array.isArrayNonEmpty(removed) ||
				Array.isArrayNonEmpty(changed) ||
				Array.isReadonlyArrayNonEmpty(savedDocuments)
			) {
				yield* publish
			}
			const [inserted, updated] = Array.partition(changed, flight =>
				Record.has(stored, flight.id) ? Result.fail(flight) : Result.succeed(flight)
			)
			const changedById = Record.fromIterableBy(changed, flight => flight.id)
			const removedIds = Array.map(removed, flight => flight.id)
			const unchanged = Array.filter(
				Array.dedupe(merged.touched),
				id => Record.has(kept, id) && !Record.has(changedById, id)
			)
			return {
				cut: cut(),
				documents: savedDocuments,
				receipt: {
					cancelled: Array.dedupe(merged.cancelled),
					inserted: {count: inserted.length, ids: Array.map(inserted, flight => flight.id)},
					removed: {count: removedIds.length, ids: removedIds},
					unchanged: {count: unchanged.length, ids: unchanged},
					unmatchedCancellations: merged.unmatchedCancellations,
					updated: {count: updated.length, ids: Array.map(updated, flight => flight.id)}
				},
				upserted: changed
			} satisfies BookingImport
		})

		const saveBooking = Effect.fnUntraced(function* <E, R>(
			userId: UserId,
			source: Effect.Effect<BookingSource, E, R>,
			channel: ImportChannel
		) {
			const prepared = yield* prepare(source, booking => extractor.read(userId, booking), places.airport).pipe(
				Effect.provideService(SecureRandom.SecureRandom, random),
				Effect.timeoutOrElse({
					duration: channel === 'share' ? '210 seconds' : '45 seconds',
					orElse: () =>
						ImportError.make({
							cause: Option.none(),
							issues: Option.none(),
							message: 'Reading the booking took too long. No segments were saved.',
							reason: 'preparation-timeout'
						})
				})
			)
			return yield* Effect.mapError(sql.withTransaction(merge(prepared.flights, prepared.attachment)), cause =>
				FlightsError.make({cause: Option.some(Redacted.make(cause)), message: 'The booking could not be saved.'})
			)
		})
		return {
			document: Effect.fn('Flights.document')(function* (id: DocumentId) {
				yield* Effect.annotateCurrentSpan('documentId', id)
				const found = yield* asFlightsError(findDocument(id))
				if (Option.isNone(found)) {
					return yield* FlightsError.make({cause: Option.none(), message: 'The booking file was not found.'})
				}
				return found.value
			}),
			events: Stream.withSpan(boardEvents(watch), 'Flights.events', {attributes: {'rpc.stream': true}}),
			find: Effect.fn('Flights.find')((id: FlightId) =>
				find(id).pipe(Effect.map(Option.map(publicFlight)), asFlightsError)
			),
			list: listAll.pipe(Effect.map(Array.map(publicFlight)), asFlightsError, Effect.withSpan('Flights.list')),
			remove: Effect.fn('Flights.remove')(function* (id: FlightId) {
				yield* Effect.annotateCurrentSpan('flightId', id)
				return yield* pipe(
					Effect.gen(function* () {
						if (Option.isNone(yield* find(id))) return false
						yield* deleteFlightDocuments(id)
						yield* flights.delete(id)
						yield* pruneDocuments
						yield* publish
						return true
					}),
					sql.withTransaction,
					Effect.mapError(cause =>
						FlightsError.make({cause: Option.some(cause), message: 'The flight was not deleted.'})
					)
				)
			}),
			// A status check owns only the live fields. Save it onto the current ticket unless the flight or report changed.
			replace: Effect.fn('Flights.replace')(function* (before: Flight, after: Flight) {
				yield* Effect.annotateCurrentSpan('flightId', before.id)
				yield* pipe(
					Effect.gen(function* () {
						const current = yield* Effect.map(find(before.id), Option.getOrUndefined)
						if (
							current === undefined ||
							trackingIdentity(publicFlight(current)) !== trackingIdentity(before) ||
							!Equal.equals(current.live, before.live) ||
							Equal.equals(current.live, after.live)
						) {
							return
						}
						yield* flights.updateVoid(
							SavedFlight.make({...Struct.pick(current, Struct.keys(SavedFlight.fields)), live: after.live})
						)
						yield* publish
					}),
					sql.withTransaction,
					asFlightsError
				)
			}),
			save: Effect.fn('Flights.save')(function* <E, R>(
				userId: UserId,
				source: Effect.Effect<BookingSource, E, R>,
				channel: ImportChannel
			) {
				yield* Effect.annotateCurrentSpan({channel, userId})
				return yield* withOutcome(saveBooking(userId, source, channel))
			}),
			watch: Function.identity<Stream.Stream<Board, FlightsError>>(watch)
		}
	})
}) {
	// The tables this service owns, made and changed at start in one transaction, under the migration table's name from when Trips kept other bookings; one statement per `sql` call, since SQLite runs only the first statement of a string.
	static readonly migrations = Layer.effectDiscard(
		Migrator.make({})({loader: Migrator.fromRecord(migrations), table: 'bookings_migrations'})
	)

	static readonly layer = Layer.provide(Layer.effect(this, this.make), this.migrations)
}
