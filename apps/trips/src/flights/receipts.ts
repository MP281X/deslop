import {Array, Cache, Deferred, Effect, Option, Order, Predicate, Redacted, Schema, String, Struct, pipe} from 'effect'

import {Digest} from 'effect/crypto'
import {SqlClient, SqlSchema} from 'effect/sql'
import type {SqlError} from 'effect/sql'

import type {UserId} from '@deslop/runtime/shared/auth'
import {keyedLock} from '@deslop/runtime/shared/keyed-lock'

import {BookingImport, FlightDocumentLink, FlightId, FlightsError, ImportId, StoredImport} from './contract.ts'
import {importOutage} from './import.ts'

export type ImportIdentity = {bytes: Uint8Array; id: ImportId; type: string}

// Storage that failed says nothing about the ticket, so the same share is worth sending again; an id that names another ticket is refused for good.
function storageError(cause: SqlError.SqlError | Schema.SchemaError | FlightsError) {
	if (Schema.is(FlightsError)(cause)) return cause
	return importOutage('The booking could not be saved.', Redacted.make(cause))
}

export const importReceipts = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient
	const digest = yield* Digest.Digest
	const lock = yield* keyedLock<ImportId>()
	const find = SqlSchema.findOneOption({
		Request: ImportId,
		Result: StoredImport,
		execute: id => sql`SELECT * FROM ${sql(StoredImport.table)} WHERE id = ${id}`
	})
	const save = SqlSchema.void({
		Request: StoredImport.insert,
		execute: row => sql`INSERT INTO ${sql(StoredImport.table)} ${sql.insert(row)}`
	})
	// Each share id's undo signal, kept long enough to outlast a reading and the upload that delivers it late.
	const undone = yield* Cache.make({
		capacity: 10_000,
		lookup: (_id: ImportId) => Deferred.make<void>(),
		timeToLive: '15 minutes'
	})
	const refused = FlightsError.make({message: 'This share was undone.'})
	return {
		// Which of these flights a share other than these landed on too, whose traces no undo may take.
		landedOn: SqlSchema.findAll({
			Request: Schema.Struct({flights: Schema.Array(FlightId), ids: Schema.Array(ImportId)}),
			Result: Schema.Struct({id: FlightId}),
			execute: asked => sql`
				SELECT DISTINCT named.value AS id
				FROM ${sql(StoredImport.table)} AS other, json_tree(other.result, '$.receipt') AS named
				WHERE NOT ${sql.in('other.id', asked.ids)} AND ${sql.in('named.value', asked.flights)}
					AND other.result ->> '$.undone' IS NOT 1
			`
		}),
		// The files every share other than these brought, whose links no undo may take.
		linkedBy: SqlSchema.findAll({
			Request: Schema.Struct({ids: Schema.Array(ImportId)}),
			Result: FlightDocumentLink,
			execute: asked => sql`
				SELECT DISTINCT file.value ->> 'flightId' AS flightId, file.value ->> 'documentId' AS documentId
				FROM ${sql(StoredImport.table)} AS other, json_each(other.result, '$.linked') AS file
				WHERE NOT ${sql.in('other.id', asked.ids)} AND other.result ->> '$.undone' IS NOT 1
			`
		}),
		once<A, E, R>(
			identity: Option.Option<ImportIdentity>,
			owner: UserId,
			prepare: Effect.Effect<A, E, R>,
			commit: (prepared: A) => Effect.Effect<BookingImport, SqlError.SqlError | Schema.SchemaError>
		) {
			const request = Option.getOrUndefined(identity)
			if (Predicate.isUndefined(request)) {
				return Effect.flatMap(prepare, prepared => Effect.mapError(sql.withTransaction(commit(prepared)), storageError))
			}
			const id = ImportId.make(String.toLowerCase(request.id))
			return lock(
				id,
				Effect.gen(function* () {
					const fingerprint = `${request.type}:${yield* digest.digestHex(Digest.sha256, request.bytes)}`
					const replay = Effect.gen(function* () {
						const saved = Option.getOrUndefined(yield* find(id))
						if (Predicate.isUndefined(saved)) return Option.none<BookingImport>()
						if (saved.fingerprint !== fingerprint || saved.owner !== owner) {
							return yield* FlightsError.make({message: 'This import ID already belongs to a different ticket.'})
						}
						// Never replay old traveller or document data over the current board.
						return Option.some(BookingImport.make({...saved.result, documents: [], replayed: true, upserted: []}))
					})
					const prior = Option.getOrUndefined(yield* Effect.mapError(replay, storageError))
					if (Predicate.isNotUndefined(prior)) return prior
					const signal = yield* Cache.get(undone, id)
					if (yield* Deferred.isDone(signal)) return yield* refused
					// Undo stops a reading underway, and a share undone before it arrived is never read.
					const ticket = yield* Effect.raceFirst(prepare, Effect.andThen(Deferred.await(signal), Effect.fail(refused)))
					// Recheck inside the same transaction as the write, including during server handover.
					return yield* Effect.mapError(
						sql.withTransaction(
							Effect.gen(function* () {
								const existing = Option.getOrUndefined(yield* replay)
								if (Predicate.isNotUndefined(existing)) return existing
								if (yield* Deferred.isDone(signal)) return yield* refused
								const result = yield* commit(ticket)
								yield* save({
									fingerprint,
									id,
									owner,
									result: {...Struct.pick(result, ['attached', 'cut', 'linked', 'receipt', 'served']), undone: false}
								})
								return result
							})
						),
						storageError
					)
				})
			)
		},
		// What a share its owner sent already saved.
		saved: (raw: ImportId, owner: UserId) =>
			Effect.mapBoth(find(ImportId.make(String.toLowerCase(raw))), {
				onFailure: storageError,
				onSuccess: Option.flatMap(row =>
					Option.liftPredicate(row.result, saved => row.owner === owner && !saved.undone)
				)
			}),
		// Marks every ticket of the share undone first, which stops a reading that holds its lock, so no later reading or commit of it lands; then hands what they already saved to `revert` under their locks.
		undo<A>(
			raw: readonly ImportId[],
			owner: UserId,
			revert: (
				saved: readonly StoredImport['result'][],
				ids: readonly ImportId[]
			) => Effect.Effect<A, SqlError.SqlError | Schema.SchemaError>
		) {
			// Locked in one order, each once, so two undos never wait on each other.
			const ids = pipe(
				raw,
				Array.map(id => ImportId.make(String.toLowerCase(id))),
				Array.dedupe,
				Array.sort(Order.String)
			)
			// Only the share's owner may stop it, so the saved rows are checked before the signal and again under the locks.
			const owned = Effect.gen(function* () {
				const saved = Array.getSomes(yield* Effect.forEach(ids, find, {concurrency: 1}))
				if (Array.some(saved, row => row.owner !== owner)) {
					return yield* FlightsError.make({message: 'This import ID already belongs to a different ticket.'})
				}
				return Array.map(saved, Struct.get('result'))
			})
			const reverted = Effect.mapError(
				sql.withTransaction(
					pipe(
						owned,
						Effect.flatMap(saved => revert(saved, ids)),
						Effect.tap(
							() =>
								sql`UPDATE ${sql(StoredImport.table)} SET result = json_set(result, '$.undone', json('true')) WHERE ${sql.in('id', ids)}`
						)
					)
				),
				storageError
			)
			return Effect.mapError(owned, storageError).pipe(
				Effect.andThen(
					Effect.forEach(
						ids,
						id =>
							pipe(
								undone,
								Cache.get(id),
								Effect.flatMap(signal => Deferred.succeed(signal, undefined))
							),
						{concurrency: 1, discard: true}
					)
				),
				Effect.andThen(Array.reduce(ids, reverted, (inner, id) => lock(id, inner)))
			)
		},
		// The shares taken back so far.
		undone: SqlSchema.findAll({
			Request: Schema.Void,
			Result: Schema.Struct({result: StoredImport.fields.result}),
			execute: () => sql`SELECT result FROM ${sql(StoredImport.table)} WHERE result ->> '$.undone' IS 1`
		})
	}
})
