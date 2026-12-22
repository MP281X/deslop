import {Array, Clock, DateTime, Effect, Option, Schema} from 'effect'

import {SecureRandom} from 'effect/crypto'
import {SqlClient, SqlSchema} from 'effect/sql'

import {
	BookingDocument,
	DocumentId,
	DocumentMime,
	FlightDocument,
	FlightDocumentLink,
	StoredDocument
} from './contract.ts'
import type {FlightId} from './contract.ts'
import type {TicketAttachment} from './import.ts'
import {SavedFlight} from './saved.ts'

// The ticket files kept per leg, one copy of each file however often it is added. Those of a deleted leg are read again only once it is brought back.
export const makeDocuments = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient
	const random = yield* SecureRandom.SecureRandom

	const findCopy = SqlSchema.findOneOption({
		Request: Schema.Struct({data: Schema.Uint8Array, mime: DocumentMime}),
		Result: Schema.Struct({addedAt: Schema.DateTimeUtcFromMillis, id: DocumentId}),
		execute: file =>
			sql`SELECT addedAt,id FROM ${sql(StoredDocument.table)} WHERE mime = ${file.mime} AND data = ${file.data} LIMIT 1`
	})

	const attach = SqlSchema.findAll({
		Request: FlightDocumentLink,
		Result: FlightDocumentLink,
		execute: row =>
			sql`INSERT OR IGNORE INTO ${sql(FlightDocumentLink.table)} ${sql.insert(row)} RETURNING flightId, documentId`
	})

	return {
		// Takes one file off one leg.
		detach: (link: FlightDocumentLink) =>
			sql`DELETE FROM ${sql(FlightDocumentLink.table)} WHERE flightId = ${link.flightId} AND documentId = ${link.documentId}`,
		find: SqlSchema.findOneOption({
			Request: DocumentId,
			Result: BookingDocument,
			execute: id => sql`
				SELECT id, mime, data FROM ${sql(StoredDocument.table)}
				WHERE id = ${id} AND id IN (
					SELECT fd.documentId FROM ${sql(FlightDocumentLink.table)} AS fd
					JOIN ${sql(SavedFlight.table)} AS f ON f.id = fd.flightId AND f.deleteAt IS NULL
				)
			`
		}),
		forget: (flightId: FlightId) => sql`DELETE FROM ${sql(FlightDocumentLink.table)} WHERE flightId = ${flightId}`,
		list: SqlSchema.findAll({
			Request: Schema.Void,
			Result: FlightDocument,
			execute: () => sql`
				SELECT fd.flightId, d.id, d.mime, d.addedAt
				FROM ${sql(FlightDocumentLink.table)} AS fd
				JOIN ${sql(StoredDocument.table)} AS d ON d.id = fd.documentId
				JOIN ${sql(SavedFlight.table)} AS f ON f.id = fd.flightId AND f.deleteAt IS NULL
				ORDER BY d.addedAt DESC, d.id
			`
		}),
		prune: sql`
			DELETE FROM ${sql(StoredDocument.table)} WHERE id NOT IN (SELECT documentId FROM ${sql(FlightDocumentLink.table)})
		`,
		// Links the file to each leg, the copy already kept when the same file was added before, and tells which links are new.
		save: Effect.fnUntraced(function* (attachment: Option.Option<TicketAttachment>, linkedIds: readonly FlightId[]) {
			if (Option.isNone(attachment) || Array.isReadonlyArrayEmpty(linkedIds)) {
				return {added: Array.empty<FlightDocumentLink>(), linked: Array.empty<FlightDocument>()}
			}
			const file = attachment.value
			const copy = yield* Option.match(yield* findCopy(file), {
				onNone: Effect.fnUntraced(function* () {
					const fresh = DocumentId.make(yield* random.uuidV4())
					const addedAt = yield* Clock.currentTimeMillis
					yield* sql`INSERT INTO ${sql(StoredDocument.table)} (id, mime, data, addedAt) VALUES (${fresh}, ${file.mime}, ${file.data}, ${addedAt})`
					return {addedAt: DateTime.makeUnsafe(addedAt), id: fresh}
				}),
				onSome: found => Effect.succeed(found)
			})
			return {
				added: Array.flatten(
					yield* Effect.forEach(
						linkedIds,
						flightId => attach(FlightDocumentLink.make({documentId: copy.id, flightId})),
						{concurrency: 1}
					)
				),
				linked: Array.map(linkedIds, flightId => FlightDocument.make({flightId, ...copy, mime: file.mime}))
			}
		})
	}
})
