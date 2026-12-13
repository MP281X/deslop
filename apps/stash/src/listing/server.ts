import {Array, Context, Effect, HashSet, Layer, Option, Stream, String, pipe} from 'effect'

import {SqlClient} from 'effect/sql'

import type {Query} from './queries.ts'
import {listingQueries} from './queries.ts'

import {NotesCursor} from '#notes/contract.ts'
import type {NotesEvent, NoteId} from '#notes/contract.ts'
import {Notes} from '#notes/server.ts'
import {queryWords} from '#notes/shared.ts'
import {asNotesError, asStorageNotesError} from '#notes/writes.ts'

function cut(version: Option.Option<number>, ...events: NotesEvent[]) {
	return [version, events] as const
}

export class Listing extends Context.Service<Listing>()('@deslop/stash/listing/server/Listing', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const queries = listingQueries(sql)
		const notes = yield* Notes

		// Read one committed cut; the stream advances its cursor only after the transaction succeeds.
		const readCut = Effect.fnUntraced(function* (previous: Option.Option<number>, query: Option.Option<Query>) {
			if (Option.isNone(previous)) {
				return cut(yield* Effect.map(queries.latestVersion(), row => Option.some(row.version)), {
					removed: [],
					reset: true,
					upserted: yield* queries.listItems(query)
				})
			}
			const changes = yield* queries.listChanges(previous.value)
			if (!Array.isReadonlyArrayNonEmpty(changes)) return cut(previous)
			const items = yield* queries.changedItems({ids: Array.map(changes, row => row.id), query})
			const present = HashSet.fromIterable(Array.map(items, item => item.id))
			return cut(Option.some(Array.lastNonEmpty(changes).version), {
				removed: pipe(
					changes,
					Array.filter(row => !HashSet.has(present, row.id)),
					Array.map(row => row.id)
				),
				reset: false,
				upserted: items
			})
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
			// A page of the notes matching a query, newest first, and how many match in all.
			list: Effect.fn('Listing.list')(function* (input: {
				cursor: Option.Option<NotesCursor>
				limit: number
				query: string
			}) {
				// A blank query lists every note; any other is read as the web's search reads it.
				const words = pipe(String.trim(input.query), Option.liftPredicate(String.isNonEmpty), Option.map(queryWords))
				// The page and its total come from one short read, so a deletion between them cannot disagree.
				const [found, total] = yield* pipe(
					Effect.all(
						[
							queries.pageItems({cursor: input.cursor, limit: input.limit + 1, query: words}),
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
			search: (query: string) => events(Option.some(queryWords(query)))
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
