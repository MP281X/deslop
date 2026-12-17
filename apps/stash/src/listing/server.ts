import {Array, Context, Effect, HashSet, Layer, Number, Option, Stream, String, Struct, Tuple, pipe} from 'effect'

import {SqlClient} from 'effect/sql'

import {listingQueries} from './queries.ts'

import {NotesCursor, NotesEvent} from '#notes/contract.ts'
import type {NoteId, NoteItem} from '#notes/contract.ts'
import {Notes} from '#notes/server.ts'
import {Query} from '#notes/shared.ts'
import {asNotesError, asStorageNotesError} from '#notes/writes.ts'

export class Listing extends Context.Service<Listing>()('@deslop/stash/listing/server/Listing', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const queries = listingQueries(sql)
		const notes = yield* Notes

		// Read one committed cut; the stream advances its cursor only after the transaction succeeds.
		const readCut = Effect.fnUntraced(function* (previous: Option.Option<number>, query: Option.Option<Query>) {
			if (Option.isNone(previous)) {
				return Tuple.make(yield* Effect.map(queries.latestVersion(), row => Option.some(row.version)), [
					NotesEvent.make({removed: [], reset: true, upserted: yield* queries.listItems(query)})
				])
			}
			const changes = yield* queries.listChanges(previous.value)
			if (!Array.isReadonlyArrayNonEmpty(changes)) return Tuple.make(previous, Array.empty<NotesEvent>())
			const items = yield* queries.changedItems({ids: Array.map(changes, Struct.get('id')), query})
			const present = HashSet.fromIterable(Array.map(items, Struct.get('id')))
			return Tuple.make(Option.some(Array.lastNonEmpty(changes).version), [
				NotesEvent.make({
					removed: pipe(
						changes,
						Array.filter(row => !HashSet.has(present, row.id)),
						Array.map(Struct.get('id'))
					),
					reset: false,
					upserted: items
				})
			])
		})

		// A slow queue reader coalesces signals, never patches: the next committed cut takes every change since its cursor.
		function events(query: Option.Option<Query>) {
			return sql.reactive(['notes'], Effect.void).pipe(
				Stream.buffer({capacity: 1, strategy: 'sliding'}),
				Stream.mapAccumEffect(
					() => Option.none<number>(),
					previous => sql.withTransaction(readCut(previous, query))
				),
				Stream.mapError(asStorageNotesError),
				Stream.withSpan(Option.isNone(query) ? 'Notes.events' : 'Notes.search', {attributes: {'rpc.stream': true}})
			)
		}

		return {
			article: (id: NoteId) => sql.reactive({noteDetail: [id]}, notes.get(id)),
			events: events(Option.none()),
			// The notes with these ids, newest first, as a page lists them; an id no longer saved is left out.
			items: Effect.fn('Listing.items')(function* (ids: readonly NoteId[]) {
				if (Array.isReadonlyArrayEmpty(ids)) return Array.empty<NoteItem>()
				return yield* asNotesError(sql.withTransaction(queries.changedItems({ids, query: Option.none()})))
			}),
			// A page of the notes matching a query, newest first, and how many match in all.
			list: Effect.fn('Listing.list')(function* (input: {
				cursor: Option.Option<NotesCursor>
				limit: number
				query: string
			}) {
				// A blank query lists every note; any other is read as the web's search reads it.
				const words = pipe(
					String.trim(input.query),
					Option.liftPredicate(String.isNonEmpty),
					Option.map(text => Query.parse(text))
				)
				// The page and its total come from one short read, so a deletion between them cannot disagree.
				const [found, total] = yield* pipe(
					Effect.all(
						[
							queries.pageItems({cursor: input.cursor, limit: Number.increment(input.limit), query: words}),
							queries.countMatching(words)
						],
						{concurrency: 1}
					),
					sql.withTransaction,
					asNotesError
				)
				const page = Array.take(found, input.limit)
				return {
					items: page,
					next: pipe(
						Array.last(page),
						Option.filter(() => found.length > input.limit),
						Option.map(note => NotesCursor.make({createdAt: note.createdAt, id: note.id}))
					),
					total: total.count
				}
			}),
			search: (query: string) => events(Option.some(Query.parse(query)))
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
