import {Array, Context, Effect, HashSet, Layer, Number, Option, Stream, String, Struct, Tuple, pipe} from 'effect'

import {SqlClient} from 'effect/sql'

import {listingQueries} from './queries.ts'

import {MatchesEvent, NotesEvent} from '#notes/contract.ts'
import type {NoteId, NoteItem, NotesCursor} from '#notes/contract.ts'
import {Notes} from '#notes/server.ts'
import {Query} from '#notes/shared.ts'
import {asNotesError, asStorageNotesError} from '#notes/writes.ts'

// The changed notes a reader no longer lists.
function without(changed: readonly NoteId[], present: readonly NoteId[]) {
	const kept = HashSet.fromIterable(present)
	return Array.filter(changed, id => !HashSet.has(kept, id))
}

export class Listing extends Context.Service<Listing>()('@deslop/stash/listing/server/Listing', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const queries = listingQueries(sql)
		const notes = yield* Notes

		// What a reader who heard everything up to `since` missed: the changes after it, or none when it must start over, at first or when its version is not of this database, such as one restored from a backup.
		const missed = Effect.fnUntraced(function* (since: Option.Option<number>) {
			const latest = (yield* queries.latestVersion()).version
			const known = Option.filter(since, version => version <= latest)
			return {
				changed: Option.isNone(known)
					? Option.none<readonly NoteId[]>()
					: Option.some(Array.map(yield* queries.listChanges(known.value), Struct.get('id'))),
				latest
			}
		})

		// Read committed cuts; the stream advances its version only after the transaction succeeds. A slow queue reader coalesces signals, never patches: the next cut takes every change since its version. The first cut always answers, even with nothing missed, so a reader that opens again knows its list is live.
		function cuts<E, R>(
			since: Option.Option<number>,
			read: (
				cut: Effect.Success<ReturnType<typeof missed>>
			) => Effect.Effect<E, Parameters<typeof asStorageNotesError>[0], R>
		) {
			return sql.reactive(['notes'], Effect.void).pipe(
				Stream.buffer({capacity: 1, strategy: 'sliding'}),
				Stream.mapAccumEffect(
					() => ({opened: false, since}),
					state =>
						sql.withTransaction(
							Effect.gen(function* () {
								const cut = yield* missed(state.since)
								const next = {opened: true, since: Option.some(cut.latest)}
								if (state.opened && Option.exists(cut.changed, Array.isReadonlyArrayEmpty)) {
									return Tuple.make(next, Array.empty<E>())
								}
								return Tuple.make(next, [yield* read(cut)])
							})
						)
				),
				Stream.mapError(asStorageNotesError)
			)
		}

		return {
			article: (id: NoteId) => sql.reactive({noteDetail: [id]}, notes.get(id)),
			events: (since: Option.Option<number>) =>
				Stream.withSpan(
					cuts(since, cut =>
						Option.match(cut.changed, {
							onNone: () =>
								Effect.map(queries.listItems, items =>
									NotesEvent.make({removed: [], reset: true, upserted: items, version: cut.latest})
								),
							onSome: changed =>
								Effect.map(queries.itemsOf(changed), items =>
									NotesEvent.make({
										removed: without(changed, Array.map(items, Struct.get('id'))),
										reset: false,
										upserted: items,
										version: cut.latest
									})
								)
						})
					),
					'Notes.events',
					{attributes: {'rpc.stream': true}}
				),
			// The notes with these ids, newest first, as a page lists them; an id no longer saved is left out.
			items: Effect.fn('Listing.items')(function* (ids: readonly NoteId[]) {
				if (Array.isReadonlyArrayEmpty(ids)) return Array.empty<NoteItem>()
				return yield* asNotesError(sql.withTransaction(queries.itemsOf(ids)))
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
				const read = yield* pipe(
					Effect.gen(function* () {
						const found = yield* queries.pageCursors({
							cursor: input.cursor,
							limit: Number.increment(input.limit),
							query: words
						})
						const page = Array.take(found, input.limit)
						const items = yield* queries.itemsOf(Array.map(page, Struct.get('id')))
						return {items, more: found.length > input.limit, page, total: (yield* queries.countMatching(words)).count}
					}),
					sql.withTransaction,
					asNotesError
				)
				// A page ends at its last note even when that one could not be read, so the next page never repeats or skips one.
				return {items: read.items, next: Option.filter(Array.last(read.page), () => read.more), total: read.total}
			}),
			search: (text: string) => {
				const query = Option.some(Query.parse(text))
				return Stream.withSpan(
					cuts(Option.none(), cut =>
						Effect.map(queries.matchingIds({ids: cut.changed, query}), rows => {
							const matched = Array.map(rows, Struct.get('id'))
							return MatchesEvent.make({
								removed: Option.match(cut.changed, {
									onNone: Array.empty<NoteId>,
									onSome: changed => without(changed, matched)
								}),
								reset: Option.isNone(cut.changed),
								upserted: matched
							})
						})
					),
					'Notes.search',
					{attributes: {'rpc.stream': true}}
				)
			}
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
