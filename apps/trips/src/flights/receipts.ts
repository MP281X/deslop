import {Effect, Option, Predicate, Redacted, Schema, String, Struct} from 'effect'

import {Digest} from 'effect/crypto'
import {SqlClient, SqlSchema} from 'effect/sql'
import type {SqlError} from 'effect/sql'

import type {UserId} from '@deslop/runtime/shared/auth'
import {keyedLock} from '@deslop/runtime/shared/keyed-lock'

import {BookingImport, FlightsError, ImportId, StoredImport} from './contract.ts'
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
					const ticket = yield* prepare
					// Recheck inside the same transaction as the write, including during server handover.
					return yield* Effect.mapError(
						sql.withTransaction(
							Effect.gen(function* () {
								const existing = Option.getOrUndefined(yield* replay)
								if (Predicate.isNotUndefined(existing)) return existing
								const result = yield* commit(ticket)
								yield* save({fingerprint, id, owner, result: Struct.pick(result, ['cut', 'receipt'])})
								return result
							})
						),
						storageError
					)
				})
			)
		}
	}
})
