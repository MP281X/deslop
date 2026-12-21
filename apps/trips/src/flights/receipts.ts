import {Cache, Deferred, Effect, Option, Predicate, Redacted, Schema, String} from 'effect'

import {Digest} from 'effect/crypto'
import {SqlClient, SqlSchema} from 'effect/sql'
import type {SqlError} from 'effect/sql'

import type {UserId} from '@deslop/runtime/shared/auth'
import {keyedLock} from '@deslop/runtime/shared/keyed-lock'

import {BookingImport, FlightsError, ImportId, StoredImport} from './contract.ts'
import type {ImportReceipt} from './contract.ts'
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
	const undone = yield* Cache.make({capacity: 10_000, lookup: () => Deferred.make<void>(), timeToLive: '15 minutes'})
	const refused = FlightsError.make({message: 'This share was undone.'})
	return {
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
								yield* save({fingerprint, id, owner, result})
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
				onSuccess: Option.flatMap(row => Option.liftPredicate(row.result.receipt, () => row.owner === owner))
			}),
		// Marks the share undone first, which stops a reading that holds the share's lock, so no later reading or commit of it lands; then hands what it already saved to `revert` under that lock.
		undo<A>(
			raw: ImportId,
			owner: UserId,
			revert: (receipt: Option.Option<ImportReceipt>) => Effect.Effect<A, SqlError.SqlError | Schema.SchemaError>
		) {
			const id = ImportId.make(String.toLowerCase(raw))
			// Only the share's owner may stop it, so the saved row is checked before the signal and again under the lock.
			const owned = Effect.gen(function* () {
				const saved = yield* find(id)
				if (Option.exists(saved, row => row.owner !== owner)) {
					return yield* FlightsError.make({message: 'This import ID already belongs to a different ticket.'})
				}
				return saved
			})
			return Effect.mapError(owned, storageError).pipe(
				Effect.andThen(Cache.get(undone, id)),
				Effect.flatMap(signal => Deferred.succeed(signal, undefined)),
				Effect.andThen(
					lock(
						id,
						Effect.mapError(
							sql.withTransaction(Effect.flatMap(owned, saved => revert(Option.map(saved, row => row.result.receipt)))),
							storageError
						)
					)
				)
			)
		}
	}
})
