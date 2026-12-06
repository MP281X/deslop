import {Array, Boolean, Context, Effect, Function, HashSet, Layer, Option, Stream, pipe} from 'effect'

import {SqlClient} from 'effect/sql'

import type {Query} from './queries.ts'
import {listingQueries} from './queries.ts'

import {queryWords} from '#notes/content.ts'
import {NotesCursor} from '#notes/contract.ts'
import type {NotesEvent, NoteChangeVersion, NoteId} from '#notes/contract.ts'
import {missing} from '#notes/server.ts'
import {asNotesError, asStorageNotesError} from '#notes/writes.ts'

function cut(version: Option.Option<number>, ...events: NotesEvent[]) {
	return [version, events] as const
}

export class Listing extends Context.Service<Listing>()('@deslop/stash/listing/server/Listing', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const queries = listingQueries(sql)

		// Read one committed cut; the stream advances its cursor only after the transaction succeeds.
		const readCut = Effect.fnUntraced(function* (previous: Option.Option<number>, query?: Query) {
			const changes = yield* Option.match(previous, {
				onNone: () => Effect.succeed(Array.empty<NoteChangeVersion>()),
				onSome: queries.listChanges
			})
			if (Option.isNone(previous)) {
				return cut(yield* Effect.map(queries.latestVersion(), row => Option.some(row.version)), {
					removed: [],
					reset: true,
					upserted: yield* queries.listItems(query)
				})
			}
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
		function events(query?: Query) {
			return pipe(
				sql.reactive(['notes'], Effect.void),
				Stream.buffer({capacity: 1, strategy: 'sliding'}),
				Stream.mapAccumEffect(
					() => Option.none<number>(),
					previous => sql.withTransaction(readCut(previous, query))
				),
				Stream.mapError(asStorageNotesError),
				Stream.withSpan(
					Boolean.match(query === undefined, {
						onFalse: Function.constant('Notes.search'),
						onTrue: Function.constant('Notes.events')
					}),
					{attributes: {'rpc.stream': true}}
				)
			)
		}

		return {
			events: events(),
			// The note just saved, or the one it joined, as the list shows it.
			item: Effect.fn('Listing.item')((id: NoteId) =>
				Effect.flatMap(
					asNotesError(queries.findItem(id)),
					Option.match({onNone: () => Effect.fail(missing), onSome: Effect.succeed})
				)
			),
			// A page of the notes matching a query, newest first, and how many match in all.
			list: Effect.fn('Listing.list')(function* (input: {
				cursor: Option.Option<NotesCursor>
				limit: number
				query: string
			}) {
				const words = queryWords(input.query)
				// The page and its total come from one short read, so a deletion between them cannot disagree.
				const [found, total] = yield* pipe(
					Effect.all(
						[queries.pageItems({...words, cursor: input.cursor, limit: input.limit + 1}), queries.countMatching(words)],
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
			search: (query: string) => events(queryWords(query))
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
