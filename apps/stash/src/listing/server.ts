import {Array, Context, DateTime, Effect, Layer, Option, Schema, Stream, String, Struct, pipe} from 'effect'

import {Digest} from 'effect/crypto'
import {SqlClient, SqlSchema} from 'effect/sql'

import {sharedRead} from '@deslop/runtime/server/shared-read'
import {answered, detached} from '@deslop/runtime/shared/spans'

import {listingQueries} from './queries.ts'

import {NoteTile, NotesError, NotesEvent, TagMark} from '#notes/contract.ts'
import type {NoteId, NoteItem, NoteStatus} from '#notes/contract.ts'
import {Query} from '#notes/shared.ts'
import {asNotesError, asStorageNotesError} from '#notes/writes.ts'
import {tileOf} from '#tiles/shared.ts'

const TilesJson = Schema.fromJsonString(Schema.Array(NoteTile))

export class Listing extends Context.Service<Listing>()('@deslop/stash/listing/server/Listing', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const queries = listingQueries(sql)

		const listTags = SqlSchema.findAll({
			Request: Schema.Void,
			Result: TagMark,
			execute: () => sql`SELECT name, symbol FROM tags ORDER BY rowid`
		})
		const digest = yield* Digest.Digest
		const readList = Effect.gen(function* () {
			const notes = Array.map(
				yield* queries.matching({limit: -1, offset: 0, query: Option.none(), status: Option.none()}),
				tileOf
			)
			yield* Effect.annotateCurrentSpan('count', notes.length)
			const text = yield* Schema.encodeEffect(TilesJson)(notes)
			const tags = yield* listTags()
			return {notes, revision: yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(text)), tags}
		})
		// The whole list each time it changes, read once for every reader.
		const lists = yield* sql.reactive(['notes'], Effect.void).pipe(
			Stream.buffer({capacity: 1, strategy: 'sliding'}),
			Stream.mapEffect(
				Effect.fnUntraced(function* (_, sent) {
					// The answer to a write goes out first, and writes close together make two lists at most.
					if (sent > 0) yield* Effect.sleep('20 millis')
					return yield* detached('Listing.read', readList)
				})
			),
			sharedRead
		)

		return {
			// Each list, and at once the latest for a reader that opens it: without its notes where it holds them already.
			events: (held: Option.Option<string>) =>
				lists.pipe(
					Stream.map((list, sent) =>
						// Only what it opens with can be the list it holds. A later one is sent even where it looks the same, as after a retry that failed again at once.
						NotesEvent.make({
							notes: Option.liftPredicate(list.notes, () => sent > 0 || !Option.contains(held, list.revision)),
							revision: list.revision,
							tags: list.tags
						})
					),
					Stream.mapError(asStorageNotesError),
					Stream.withSpan('Notes.events', {attributes: {'rpc.stream': true}})
				),
			// The notes with these ids, in their order; an id no longer saved is left out.
			items: Effect.fn('Listing.items')(function* (ids: readonly NoteId[]) {
				if (Array.isReadonlyArrayEmpty(ids)) return Array.empty<NoteItem>()
				return yield* asNotesError(sql.withTransaction(queries.itemsOf(ids)))
			}),
			// A page of the notes a query finds, and how many it finds in all. A #tag that does not exist fails with those that do.
			list: Effect.fn('Listing.list')(function* (input: {
				limit: number
				offset: number
				query: string
				status: Option.Option<NoteStatus>
			}) {
				// A blank query lists every note; any other is read as the web's search reads it.
				const search = {
					query: pipe(
						String.trim(input.query),
						Option.liftPredicate(String.isNonEmpty),
						Option.map(text => Query.parse(text))
					),
					status: input.status
				}
				// The page and its total come from one short read, so a deletion between them cannot disagree.
				const read = yield* pipe(
					Effect.all(
						{
							items: queries.matching({limit: input.limit, offset: input.offset, ...search}),
							tags: Effect.map(listTags(), Array.map(Struct.get('name'))),
							total: Effect.map(queries.countMatching(search), Struct.get('count'))
						},
						{concurrency: 1}
					),
					sql.withTransaction,
					asNotesError
				)
				const unknown = pipe(
					search.query,
					Option.match({onNone: Array.empty<string>, onSome: Struct.get('tags')}),
					Array.difference<string>(read.tags)
				)
				if (Array.isReadonlyArrayNonEmpty(unknown)) {
					return yield* answered(
						NotesError.make({
							message: `There is no #${Array.join(unknown, ' or #')}. The tags are #${Array.join(read.tags, ', #')}.`
						})
					)
				}
				return {...read, next: Option.liftPredicate(input.offset + input.limit, offset => offset < read.total)}
			}),
			// What a note says, and again each time that changes; nothing once it is gone.
			page: (id: NoteId) =>
				sql
					.reactive(['notes'], sql.withTransaction(queries.pageOf(id)))
					.pipe(
						Stream.flatMap(Option.match({onNone: () => Stream.empty, onSome: Stream.make})),
						Stream.changes,
						Stream.mapError(asStorageNotesError),
						Stream.withSpan('Notes.page', {attributes: {'rpc.stream': true}})
					),
			widget: Effect.withSpan(
				Effect.gen(function* () {
					return yield* asNotesError(queries.widget(DateTime.subtract(yield* DateTime.now, {days: 1})))
				}),
				'Listing.widget'
			)
		}
	})
}) {
	static readonly layer = Layer.provide(Layer.effect(this, this.make), Digest.layerWebCrypto)
}
