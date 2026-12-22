import {
	Array,
	Context,
	DateTime,
	Duration,
	Effect,
	Equal,
	Exit,
	HashMap,
	HashSet,
	Layer,
	MutableRef,
	Option,
	Predicate,
	Record,
	Ref,
	Result,
	Schema,
	Stream,
	String,
	Struct,
	flow,
	pipe
} from 'effect'

import {Digest, SecureRandom} from 'effect/crypto'
import {HttpClient, HttpClientRequest, HttpClientResponse} from 'effect/http'
import {Reactivity} from 'effect/reactivity'
import type {SqlError} from 'effect/sql'
import {Migrator, SqlClient, SqlModel, SqlSchema} from 'effect/sql'

import {sweepDeletions, undoUntil} from '@deslop/runtime/server/deletions'
import type {UserId} from '@deslop/runtime/shared/auth'
import {fetchDecoded, retryRead} from '@deslop/runtime/shared/fetch'
import {withOutcome} from '@deslop/runtime/shared/spans'

import {CutBoard, boardEvents} from './board.ts'
import {mergeBooking} from './bookings.ts'
import {
	type Flight,
	type DocumentId,
	Board,
	BoardCut,
	BookingImport,
	FlightChanges,
	FlightDocumentLink,
	FlightId,
	FlightsError,
	ImportError,
	type ImportId,
	ImportReceipt,
	Place,
	PlaceCode,
	type StoredImport,
	UndoneShare
} from './contract.ts'
import {makeDocuments} from './documents.ts'
import {Extractor} from './extractor.ts'
import {importOutage, prepare} from './import.ts'
import type {BookingSource, TicketAttachment} from './import.ts'
import {migrations} from './migrations.ts'
import {importReceipts, type ImportIdentity} from './receipts.ts'
import {SavedFlight, publicFlight} from './saved.ts'
import {byDeparture} from './shared.ts'

import {trackingIdentity} from '#tracking/status.ts'

class Airport extends Schema.Class<Airport, {readonly brand: unique symbol}>('trips/Airport')({
	city: Schema.String,
	iata: PlaceCode.check(Schema.isMinLength(1)),
	icao: Schema.String,
	lat: Schema.Finite,
	lon: Schema.Finite,
	name: Schema.String,
	tz: Schema.NonEmptyString
}) {}

export class Places extends Context.Service<
	Places,
	// An unknown code is the ticket's; a list that could not be read is not.
	{readonly airport: (code: string) => Effect.Effect<Place, FlightsError | ImportError>}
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
					retryRead('2 seconds'),
					Effect.map(
						flow(
							Record.values,
							Array.filterMap(entry =>
								Option.match(Schema.decodeUnknownOption(Airport)(entry), {
									onNone: () => Result.failVoid,
									onSome: airport => Result.succeed([airport.iata, airport] as const)
								})
							),
							Record.fromEntries
						)
					)
				),
				exit => Exit.match(exit, {onFailure: () => Duration.zero, onSuccess: () => Duration.days(30)})
			)

			return Places.of({
				airport: Effect.fn('Places.airport')(function* (code) {
					const airport = yield* pipe(
						yield* Effect.mapError(index, cause => importOutage('The airport list could not be read.', cause)),
						Record.get(PlaceCode.make(String.toUpperCase(String.trim(code)))),
						Effect.fromOption,
						Effect.mapError(() => FlightsError.make({message: `Unknown airport code ${code}.`}))
					)
					return Place.make({
						city: Option.some(airport.city),
						code: Option.some(airport.iata),
						latitude: Option.some(airport.lat),
						longitude: Option.some(airport.lon),
						name: airport.name,
						timeZone: airport.tz
					})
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
		const receipts = yield* importReceipts
		// Writes tell this Reactivity of their commits, so callers need none of their own.
		const reactivity = yield* Reactivity.Reactivity
		const epoch = yield* random.uuidV4()
		const revision = MutableRef.make(0)
		function cut() {
			return BoardCut.make({epoch, revision: MutableRef.get(revision)})
		}
		// Stamp writes while SQL serializes them. Rollbacks can leave gaps, but only committed writes publish.
		const publish = Effect.andThen(
			Effect.sync(() => MutableRef.increment(revision)),
			sql.afterCommit(Effect.sync(() => reactivity.invalidateUnsafe(['flights'])))
		)

		const flights = yield* SqlModel.makeRepository(SavedFlight, {
			idColumn: 'id',
			spanPrefix: 'Flights',
			tableName: SavedFlight.table
		})

		// Soonest first, live delays included, as the phone lists them, without the deleted ones an Undo can still bring back.
		const listAll = Effect.map(
			SqlSchema.findAll({
				Request: Schema.Void,
				Result: SavedFlight,
				execute: () => sql`SELECT * FROM ${sql(SavedFlight.table)} WHERE deleteAt IS NULL`
			})(),
			Array.sort(byDeparture)
		)

		const listIds = SqlSchema.findAll({
			Request: Schema.Void,
			Result: Schema.Struct({id: FlightId}),
			execute: () => sql`SELECT id FROM ${sql(SavedFlight.table)}`
		})()
		const listHidden = SqlSchema.findAll({
			Request: Schema.Void,
			Result: SavedFlight,
			execute: () => sql`SELECT * FROM ${sql(SavedFlight.table)} WHERE deleteAt IS NOT NULL`
		})()

		const find = SqlSchema.findOneOption({
			Request: FlightId,
			Result: SavedFlight,
			execute: id => sql`SELECT * FROM ${sql(SavedFlight.table)} WHERE id = ${id} AND deleteAt IS NULL`
		})
		const findStored = SqlSchema.findAll({
			Request: Schema.Array(FlightId),
			Result: SavedFlight,
			execute: ids =>
				Array.isReadonlyArrayEmpty(ids)
					? sql`SELECT * FROM ${sql(SavedFlight.table)} WHERE 0`
					: sql`SELECT * FROM ${sql(SavedFlight.table)} WHERE id IN ${sql.in(ids)}`
		})
		// When each flight last came back at an Undo, whose ended Live Activity may then start again; known in memory only, so a restart in those seconds leaves it ended.
		const returned = yield* Ref.make(HashMap.empty<FlightId, DateTime.Utc>())

		const documents = yield* makeDocuments
		// A flight goes with its links to booking files; the caller prunes files nothing links any more.
		function forget(id: FlightId) {
			return Effect.andThen(documents.forget(id), flights.delete(id))
		}
		// A flight two devices delete stays for the later one's Undo, whole as long.
		const hide = SqlSchema.findOneOption({
			Request: Schema.Struct({deleteAt: Schema.DateTimeUtcFromMillis, id: FlightId}),
			Result: Schema.Struct({id: FlightId}),
			execute: row =>
				sql`UPDATE ${sql(SavedFlight.table)} SET deleteAt = ${row.deleteAt} WHERE id = ${row.id} RETURNING id`
		})
		const unhide = SqlSchema.findOneOption({
			Request: FlightId,
			Result: Schema.Struct({id: FlightId}),
			execute: id =>
				sql`UPDATE ${sql(SavedFlight.table)} SET deleteAt = NULL WHERE id = ${id} AND deleteAt IS NOT NULL RETURNING id`
		})
		const findDue = SqlSchema.findOneOption({
			Request: Schema.Struct({due: Schema.DateTimeUtcFromMillis, id: FlightId}),
			Result: Schema.Struct({id: FlightId}),
			execute: asked =>
				sql`SELECT id FROM ${sql(SavedFlight.table)} WHERE id = ${asked.id} AND deleteAt <= ${asked.due}`
		})

		const board = sql.withTransaction(
			Effect.gen(function* () {
				const rows = yield* listAll
				return CutBoard.make({cut: cut(), documents: yield* documents.list(), flights: Array.map(rows, publicFlight)})
			})
		)
		const watch = yield* sql
			.reactive(['flights'], board)
			.pipe(
				Stream.mapError(asStorageFlightsError),
				Stream.withSpan('Flights.watch', {attributes: {'rpc.stream': true}}),
				Stream.share({capacity: 1, replay: 1, strategy: 'sliding'})
			)

		// Every segment merges into the flights as they are inside the caller's write transaction, so two saves never lose each other's merge; a flight a rebooking left with nobody on it goes. A deleted flight is gone here too; a ticket that would have changed it, such as another for the same service or a rebooking off it, ends its Undo, which would bring back what that ticket replaced.
		const merge = Effect.fnUntraced(function* (
			incoming: readonly SavedFlight[],
			attachment: Option.Option<TicketAttachment>
		) {
			const current = yield* listAll
			const stored = Record.fromIterableBy(current, Struct.get('id'))
			const merged = mergeBooking(current, incoming)
			const kept = Record.fromIterableBy(merged.flights, Struct.get('id'))
			const removed = Array.filter(current, flight => !Record.has(kept, flight.id))
			const writes = Array.filter(merged.flights, flight => !Equal.equals(stored[flight.id], flight))

			yield* Effect.forEach(removed, flight => forget(flight.id), {concurrency: 1, discard: true})
			if (Array.isReadonlyArrayNonEmpty(removed)) yield* documents.prune
			yield* Effect.forEach(
				writes,
				flight => (Record.has(stored, flight.id) ? flights.updateVoid(flight) : flights.insertVoid(flight)),
				{concurrency: 1, discard: true}
			)
			const files = yield* documents.save(
				attachment,
				Array.filter(Array.dedupe(merged.touched), id => Record.has(kept, id))
			)
			// Each deleted flight is judged on its own, so no other one deleted with it holds the ticket back.
			const ended = Array.filter(yield* listHidden, flight => {
				const alone = mergeBooking([flight], incoming)
				return Array.contains(alone.touched, flight.id) || !Equal.equals(Array.head(alone.flights), Option.some(flight))
			})
			yield* Effect.forEach(ended, flight => forget(flight.id), {concurrency: 1, discard: true})
			if (Array.isReadonlyArrayNonEmpty(ended)) yield* documents.prune
			const changed = pipe(
				writes,
				Array.map(publicFlight),
				Array.filter(flight => {
					const before = stored[flight.id]
					return Predicate.isUndefined(before) || !Equal.equals(publicFlight(before), flight)
				})
			)
			if (
				Array.isArrayNonEmpty(removed) ||
				Array.isArrayNonEmpty(changed) ||
				Array.isReadonlyArrayNonEmpty(files.linked)
			) {
				yield* publish
			}
			const [inserted, updated] = Array.partition(changed, flight =>
				Record.has(stored, flight.id) ? Result.fail(flight) : Result.succeed(flight)
			)
			const changedById = Record.fromIterableBy(changed, Struct.get('id'))
			const removedIds = Array.map(removed, Struct.get('id'))
			const unchanged = Array.filter(
				Array.dedupe(merged.touched),
				id => Record.has(kept, id) && !Record.has(changedById, id)
			)
			const untouched = HashSet.fromIterable(unchanged)
			return BookingImport.make({
				attached: Array.filter(files.added, link => HashSet.has(untouched, link.flightId)),
				cut: cut(),
				documents: files.linked,
				linked: Array.map(files.linked, file =>
					FlightDocumentLink.make({documentId: file.id, flightId: file.flightId})
				),
				receipt: ImportReceipt.make({
					cancelled: Array.dedupe(merged.cancelled),
					inserted: FlightChanges.of(Array.map(inserted, Struct.get('id'))),
					removed: FlightChanges.of(removedIds),
					unchanged: FlightChanges.of(unchanged),
					unmatchedCancellations: merged.unmatchedCancellations,
					updated: FlightChanges.of(Array.map(updated, Struct.get('id')))
				}),
				replayed: false,
				served: Array.filter(Array.dedupe(merged.touched), id => Record.has(kept, id)),
				upserted: changed
			})
		})

		const prepareBooking = Effect.fnUntraced(function* <E, R>(
			userId: UserId,
			source: Effect.Effect<BookingSource, E, R>
		) {
			return yield* prepare(source, booking => extractor.read(userId, booking), places.airport).pipe(
				Effect.provideService(SecureRandom.SecureRandom, random),
				Effect.timeoutOrElse({
					duration: '210 seconds',
					orElse: () =>
						ImportError.make({
							issues: Option.none(),
							message: 'Reading the booking took too long. No segments were saved.',
							reason: 'preparation-timeout'
						})
				})
			)
		})
		yield* sweepDeletions(SavedFlight.table, {
			id: FlightId,
			keys: ['flights'],
			purge: (id, due) =>
				pipe(
					findDue({due, id}),
					Effect.flatMap(
						Option.match({onNone: () => Effect.void, onSome: () => Effect.andThen(forget(id), documents.prune)})
					),
					sql.withTransaction
				)
		})

		// Takes back what the tickets of one share saved.
		const takeBack = Effect.fnUntraced(function* (saved: readonly StoredImport['result'][], ids: readonly ImportId[]) {
			const taken = Array.map(saved, Struct.get('receipt'))
			const others = yield* receipts.linkedBy({ids})
			// What an earlier undo left because these tickets were on it too goes with them.
			const claims = [...saved, ...Array.map(yield* receipts.undone(undefined), Struct.get('result'))]
			const attached = pipe(
				claims,
				Array.flatMap(Struct.get('attached')),
				Array.intersection(Array.flatMap(saved, Struct.get('linked'))),
				Array.difference(others)
			)
			const reached = Array.flatMap(taken, receipt => [
				...receipt.inserted.ids,
				...receipt.unchanged.ids,
				...receipt.updated.ids
			])
			// One deleted meanwhile goes for good too, so no Undo brings back a share that was taken back, though it is not counted: it had already left. One another share is on may still come back, so it counts as kept.
			const stored = yield* findStored(
				pipe(
					claims,
					Array.flatMap(share => share.receipt.inserted.ids),
					Array.intersection(reached)
				)
			)
			const present = Array.map(stored, Struct.get('id'))
			const hidden = pipe(
				stored,
				Array.filter(flight => Option.isSome(flight.deleteAt)),
				Array.map(Struct.get('id'))
			)
			const joined = Array.map(yield* receipts.landedOn({flights: present, ids}), Struct.get('id'))
			const added = Array.difference(present, joined)
			yield* Effect.forEach(added, forget, {concurrency: 1, discard: true})
			yield* Effect.forEach(attached, documents.detach, {concurrency: 1, discard: true})
			if (Array.isReadonlyArrayNonEmpty(added) || Array.isReadonlyArrayNonEmpty(attached)) {
				yield* documents.prune
				yield* publish
			}
			const changed = Array.flatMap(taken, receipt => [...receipt.updated.ids, ...receipt.removed.ids])
			return UndoneShare.make({
				kept: Array.difference(Array.dedupe([...changed, ...joined]), added).length,
				removed: Array.difference(added, hidden).length
			})
		})

		return {
			document: Effect.fn('Flights.document')(function* (id: DocumentId) {
				yield* Effect.annotateCurrentSpan('documentId', id)
				const found = yield* asFlightsError(documents.find(id))
				if (Option.isNone(found)) {
					return yield* FlightsError.make({message: 'The booking file was not found.'})
				}
				return found.value
			}),
			events: Stream.withSpan(boardEvents(watch), 'Flights.events', {attributes: {'rpc.stream': true}}),
			find: Effect.fn('Flights.find')((id: FlightId) =>
				find(id).pipe(Effect.map(Option.map(publicFlight)), asFlightsError)
			),
			findMany: Effect.fn('Flights.findMany')((ids: readonly FlightId[]) =>
				findStored(ids).pipe(
					Effect.map(
						flow(
							Array.filter(flight => Option.isNone(flight.deleteAt)),
							Array.map(publicFlight)
						)
					),
					asFlightsError
				)
			),
			// Every flight kept, with the deleted ones an Undo can still bring back, whose traces stay as long.
			kept: Effect.map(asFlightsError(listIds), Array.map(Struct.get('id'))),
			list: listAll.pipe(Effect.map(Array.map(publicFlight)), asFlightsError, Effect.withSpan('Flights.list')),
			// Hides the flight everywhere at once; the sweep deletes it unless it is brought back first.
			remove: Effect.fn('Flights.remove')(function* (id: FlightId) {
				yield* Effect.annotateCurrentSpan('flightId', id)
				return yield* pipe(
					Effect.gen(function* () {
						if (Option.isNone(yield* hide({deleteAt: yield* undoUntil, id}))) return false
						yield* publish
						return true
					}),
					sql.withTransaction,
					Effect.mapError(cause =>
						FlightsError.make({cause: Option.some(cause), message: 'The train was not deleted.'})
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
							Predicate.isUndefined(current) ||
							!Equal.equals(trackingIdentity(publicFlight(current)), trackingIdentity(before)) ||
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
			// Undoes a removal, whole as it was, unless the flight is gone for good.
			restore: Effect.fn('Flights.restore')(function* (id: FlightId) {
				yield* Effect.annotateCurrentSpan('flightId', id)
				return yield* pipe(
					Effect.gen(function* () {
						if (Option.isNone(yield* unhide(id))) return Option.isSome(yield* find(id))
						const now = yield* DateTime.now
						yield* Ref.update(returned, HashMap.set(id, now))
						yield* publish
						return true
					}),
					sql.withTransaction,
					Effect.mapError(cause =>
						FlightsError.make({cause: Option.some(cause), message: 'The train was not brought back.'})
					)
				)
			}),
			// When flights came back at an Undo.
			returned: Ref.get(returned),
			save: Effect.fn('Flights.save')(function* <E, R>(
				userId: UserId,
				source: Effect.Effect<BookingSource, E, R>,

				identity: Option.Option<ImportIdentity> = Option.none()
			) {
				yield* Effect.annotateCurrentSpan({channel: 'share', userId})
				const prepareTicket = prepareBooking(userId, source)
				return yield* withOutcome(
					receipts.once(identity, userId, prepareTicket, ticket => merge(ticket.flights, ticket.attachment))
				)
			}),
			// The trips a share landed in, as its receipt names them.
			shared: Effect.fn('Flights.shared')(function* (userId: UserId, id: ImportId) {
				return yield* receipts.saved(id, userId)
			}),
			// Takes one share's tickets back together: a reading underway stops, the flights they added go with their files, and a file they only added to a flight comes off. A flight they changed keeps the change, and one another share landed on stays whole.
			undo: Effect.fn('Flights.undo')(function* (userId: UserId, ids: readonly ImportId[]) {
				yield* Effect.annotateCurrentSpan({importIds: ids, userId})
				return yield* receipts.undo(ids, userId, takeBack)
			}),
			watch: Stream.map(watch, snapshot => Board.make(snapshot))
		}
	})
}) {
	// The tables this service owns, made and changed at start in one transaction, under the migration table's name from when Trips kept other bookings; one statement per `sql` call, since SQLite runs only the first statement of a string.
	static readonly migrations = Layer.effectDiscard(
		Migrator.make({})({loader: Migrator.fromRecord(migrations), table: 'bookings_migrations'})
	)

	static readonly layer = Layer.provide(Layer.effect(this, this.make), [this.migrations, Digest.layerWebCrypto])
}
