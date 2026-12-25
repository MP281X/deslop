import {
	Array,
	Context,
	Duration,
	Effect,
	Equal,
	Exit,
	Layer,
	Option,
	Predicate,
	Record,
	Redacted,
	Result,
	Schema,
	Stream,
	String,
	Struct,
	flow,
	pipe
} from 'effect'

import {SecureRandom} from 'effect/crypto'
import {HttpClient, HttpClientRequest} from 'effect/http'
import {Reactivity} from 'effect/reactivity'
import type {SqlError} from 'effect/sql'
import {SqlClient, SqlModel, SqlSchema} from 'effect/sql'

import {layerMigrations} from '@deslop/runtime/server/migrations'
import {sharedRead} from '@deslop/runtime/server/shared-read'
import type {UserId} from '@deslop/runtime/shared/auth'
import {fetchDecoded, okJson, retryRead} from '@deslop/runtime/shared/fetch'
import {keyedLock} from '@deslop/runtime/shared/keyed-lock'
import {withOutcome, answered} from '@deslop/runtime/shared/spans'

import {mergeBooking} from './bookings.ts'
import {Ride, Board, RideId, RidesError, ImportError, ImportId, Place, PlaceCode, SavedImport} from './contract.ts'
import type {DocumentId} from './contract.ts'
import {makeDocuments} from './documents.ts'
import {Extractor} from './extractor.ts'
import {prepare} from './import.ts'
import type {BookingSource, TicketAttachment} from './import.ts'
import {migrations} from './migrations.ts'
import {byDeparture} from './shared.ts'

import {trackingIdentity} from '#tracking/status.ts'

class Airport extends Schema.Class<Airport, {readonly brand: unique symbol}>('trips/Airport')({
	city: Schema.String,
	iata: PlaceCode.check(Schema.isMinLength(1)),
	lat: Schema.Finite,
	lon: Schema.Finite,
	name: Schema.String,
	tz: Schema.NonEmptyString
}) {}

export class Places extends Context.Service<Places>()('@deslop/trips/rides/server/Places', {
	make: Effect.gen(function* () {
		// Only a save reads the open airport dataset with its zone and coordinates, and a save already needs the network, so it is fetched again rather than stored: once per start, then monthly.
		const index = yield* Effect.cachedWithTTL(
			fetchDecoded(
				HttpClientRequest.get('https://raw.githubusercontent.com/mwgg/Airports/master/airports.json'),
				okJson(Schema.Record(Schema.String, Schema.Unknown)),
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

		return {
			// An unknown code is the ticket's; a list that could not be read is not.
			airport: Effect.fn('Places.airport')(function* (code: string) {
				const airport = yield* pipe(
					yield* Effect.mapError(index, cause =>
						ImportError.make({cause: Option.some(cause), message: 'The airport list could not be read.'})
					),
					Record.get(PlaceCode.make(String.toUpperCase(String.trim(code)))),
					Effect.fromOption(() => answered(RidesError.make({message: `Unknown airport code ${code}.`})))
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
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}

declare module 'effect/reactivity/Reactivity' {
	interface Keys {
		readonly rides: never
	}
}

function asStorageRidesError(cause: SqlError.SqlError | Schema.SchemaError) {
	return RidesError.make({cause: Option.some(cause), message: 'The trips storage failed.'})
}

const asRidesError = Effect.mapError(asStorageRidesError)

// Storage that failed says nothing about the ticket, so the same share is worth sending again.
function unsaved(cause: SqlError.SqlError | Schema.SchemaError) {
	return ImportError.make({cause: Option.some(Redacted.make(cause)), message: 'The booking could not be saved.'})
}

export class Rides extends Context.Service<Rides>()('@deslop/trips/rides/server/Rides', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const places = yield* Places
		const extractor = yield* Extractor
		const random = yield* SecureRandom.SecureRandom
		// Writes tell this Reactivity of their commits, so callers need none of their own.
		const reactivity = yield* Reactivity.Reactivity
		// Only committed writes tell the readers.
		const publish = sql.afterCommit(Effect.sync(() => reactivity.invalidateUnsafe(['rides'])))

		const rides = yield* SqlModel.makeRepository(Ride, {idColumn: 'id', spanPrefix: 'Rides', tableName: Ride.table})

		// Soonest first, live delays included, as the phone lists them.
		const listAll = Effect.map(
			SqlSchema.findAll({Request: Schema.Void, Result: Ride, execute: () => sql`SELECT * FROM ${sql(Ride.table)}`})(),
			Array.sort(byDeparture)
		)

		const find = SqlSchema.findOneOption({
			Request: RideId,
			Result: Ride,
			execute: id => sql`SELECT * FROM ${sql(Ride.table)} WHERE id = ${id}`
		})
		const findImport = SqlSchema.findOneOption({
			Request: ImportId,
			Result: SavedImport,
			execute: id => sql`SELECT * FROM ${sql(SavedImport.table)} WHERE id = ${id}`
		})
		const saveImport = SqlSchema.void({
			Request: SavedImport.insert,
			execute: row => sql`INSERT INTO ${sql(SavedImport.table)} ${sql.insert(row)}`
		})
		const documents = yield* makeDocuments
		// A ride goes with its links to booking files; the caller prunes files nothing links any more.
		function forget(id: RideId) {
			return Effect.andThen(documents.forget(id), rides.delete(id))
		}
		const board = sql.withTransaction(
			Effect.map(Effect.all({documents: documents.list(), rides: listAll}, {concurrency: 1}), rows => Board.make(rows))
		)
		const watch = yield* sql
			.reactive(['rides'], board)
			.pipe(
				Stream.mapError(asStorageRidesError),
				Stream.withSpan('Rides.watch', {attributes: {'rpc.stream': true}}),
				sharedRead
			)

		// Every segment merges into the rides as they are inside the caller's write transaction, so two saves never lose each other's merge; a ride rebooked onto another goes.
		const merge = Effect.fnUntraced(function* (incoming: readonly Ride[], attachment: Option.Option<TicketAttachment>) {
			const current = yield* listAll
			const stored = Record.fromIterableBy(current, Struct.get('id'))
			const merged = mergeBooking(current, incoming)
			if (Array.isReadonlyArrayEmpty(merged.touched)) {
				return yield* answered(RidesError.make({message: 'No reservation in Trips matches this cancellation.'}))
			}
			const kept = Record.fromIterableBy(merged.rides, Struct.get('id'))
			const removed = Array.filter(current, ride => !Record.has(kept, ride.id))
			const writes = Array.filter(merged.rides, ride => !Equal.equals(stored[ride.id], ride))

			yield* Effect.forEach(removed, ride => forget(ride.id), {concurrency: 1, discard: true})
			if (Array.isReadonlyArrayNonEmpty(removed)) yield* documents.prune
			yield* Effect.forEach(
				writes,
				ride => (Record.has(stored, ride.id) ? rides.updateVoid(ride) : rides.insertVoid(ride)),
				{concurrency: 1, discard: true}
			)
			const rideIds = Array.filter(Array.dedupe(merged.touched), id => Record.has(kept, id))
			yield* documents.save(attachment, rideIds)
			yield* publish
			return rideIds
		})

		// The same share can be on its way twice, so the second waits for the first one's answer.
		const lock = yield* keyedLock<ImportId>()
		const keep = Effect.fnUntraced(
			function* (id: ImportId, ticket: Effect.Success<ReturnType<typeof prepare>>) {
				const rideIds = yield* merge(ticket.rides, ticket.attachment)
				yield* saveImport({id, rideIds})
				return rideIds
			},
			sql.withTransaction,
			Effect.catchTags({SchemaError: unsaved, SqlError: unsaved})
		)

		const importBooking = Effect.fnUntraced(function* <E, R>(id: ImportId, source: Effect.Effect<BookingSource, E, R>) {
			const ticket = yield* prepare(source, extractor.read, places.airport).pipe(
				Effect.provideService(SecureRandom.SecureRandom, random),
				Effect.timeoutOrElse({
					duration: '210 seconds',
					orElse: () => ImportError.make({message: 'Reading it took too long.'})
				})
			)
			return yield* keep(id, ticket)
		})
		const saveOnce = Effect.fnUntraced(function* <E, R>(id: ImportId, source: Effect.Effect<BookingSource, E, R>) {
			const saved = yield* Effect.mapError(findImport(id), unsaved)
			const rideIds = yield* Option.match(saved, {
				onNone: () => importBooking(id, source),
				onSome: found => Effect.succeed(found.rideIds)
			})
			const stored = Record.fromIterableBy(yield* Effect.mapError(listAll, unsaved), Struct.get('id'))
			return pipe(
				rideIds,
				Array.map(rideId => Record.get(stored, rideId)),
				Array.getSomes,
				Array.sort(byDeparture)
			)
		})
		return {
			// Each committed write, and one at first; it reads nothing, so a storage that fails never ends it.
			changed: reactivity.stream(['rides'], Effect.void),
			document: Effect.fn('Rides.document')(function* (id: DocumentId) {
				yield* Effect.annotateCurrentSpan('documentId', id)
				const found = yield* asRidesError(documents.find(id))
				if (Option.isNone(found)) {
					return yield* answered(RidesError.make({message: 'The booking file was not found.'}))
				}
				return found.value
			}),
			list: listAll.pipe(asRidesError, Effect.withSpan('Rides.list')),
			// Deletes the ride and the files only it had; one already gone, such as rebooked meanwhile, fails.
			remove: Effect.fn('Rides.remove')(function* (id: RideId) {
				yield* Effect.annotateCurrentSpan('rideId', id)
				if (
					!(yield* pipe(
						Effect.gen(function* () {
							if (Option.isNone(yield* find(id))) return false
							yield* forget(id)
							yield* documents.prune
							yield* publish
							return true
						}),
						sql.withTransaction,
						asRidesError
					))
				) {
					return yield* answered(RidesError.make({message: 'It was already gone.'}))
				}
			}),
			// A status check owns only the live fields. Save it onto the current ticket unless the ride or report changed.
			replace: Effect.fn('Rides.replace')(function* (before: Ride, after: Ride) {
				yield* Effect.annotateCurrentSpan('rideId', before.id)
				yield* pipe(
					Effect.gen(function* () {
						const current = yield* Effect.map(find(before.id), Option.getOrUndefined)
						if (
							Predicate.isUndefined(current) ||
							!Equal.equals(trackingIdentity(current), trackingIdentity(before)) ||
							!Equal.equals(current.live, before.live) ||
							Equal.equals(current.live, after.live)
						) {
							return
						}
						yield* rides.updateVoid(Ride.make(Struct.assign(current, {live: after.live})))
						yield* publish
					}),
					sql.withTransaction,
					asRidesError
				)
			}),
			// The rides the share is for, soonest first.
			save: Effect.fn('Rides.save')(function* <E, R>(
				userId: UserId,
				id: ImportId,
				source: Effect.Effect<BookingSource, E, R>
			) {
				yield* Effect.annotateCurrentSpan({channel: 'share', userId})
				return yield* withOutcome(lock(id, saveOnce(id, source)))
			}),
			// The whole board now and after each change; a slow reader skips to the latest.
			watch
		}
	})
}) {
	// The tables this service owns, made and changed at start in one transaction, under the migration table's name from when Trips kept other bookings; one statement per `sql` call, since SQLite runs only the first statement of a string.
	static readonly migrations = layerMigrations('bookings_migrations', migrations)

	static readonly layer = Layer.provide(Layer.effect(this, this.make), this.migrations)
}
