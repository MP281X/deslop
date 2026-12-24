import {Array, Context, Effect, Layer, Option, Stream, String, Struct, Tuple, pipe} from 'effect'

import {SecureRandom} from 'effect/crypto'
import {SqlClient} from 'effect/sql'

import {listingQueries} from './queries.ts'

import {ListVersion, NotesEvent} from '#notes/contract.ts'
import type {NoteId, NoteItem, NoteStatus, NotesCursor} from '#notes/contract.ts'
import {Query} from '#notes/shared.ts'
import {asNotesError, asStorageNotesError} from '#notes/writes.ts'
import {tileOf} from '#tiles/shared.ts'

export class Listing extends Context.Service<Listing>()('@deslop/stash/listing/server/Listing', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const queries = listingQueries(sql)

		const epoch = yield* Effect.sync(() => SecureRandom.uuidV4Unsafe())

		// What a reader who heard everything up to `since` missed: the changes after it, or none when it must start over.
		const missed = Effect.fnUntraced(function* (since: Option.Option<number>) {
			const latest = (yield* queries.latestVersion()).version
			return {
				changed: Option.isNone(since)
					? Option.none<readonly NoteId[]>()
					: Option.some(Array.map(yield* queries.listChanges(since.value), Struct.get('id'))),
				latest
			}
		})

		return {
			// Read committed cuts; the stream advances its version only after the transaction succeeds. A slow queue reader coalesces signals, never patches: the next cut takes every change since its version. The first cut always answers, even with nothing missed, so a reader that opens again knows its list is live.
			events: (held: Option.Option<ListVersion>) =>
				sql.reactive(['notes'], Effect.void).pipe(
					Stream.buffer({capacity: 1, strategy: 'sliding'}),
					Stream.mapAccumEffect(
						() => ({
							opened: false,
							since: pipe(
								held,
								Option.filter(at => at.epoch === epoch),
								Option.map(Struct.get('version'))
							)
						}),
						state =>
							sql.withTransaction(
								Effect.gen(function* () {
									const cut = yield* missed(state.since)
									const next = {opened: true, since: Option.some(cut.latest)}
									if (state.opened && Option.exists(cut.changed, Array.isReadonlyArrayEmpty)) {
										return Tuple.make(next, Array.empty<NotesEvent>())
									}
									const version = ListVersion.make({epoch, version: cut.latest})
									const items = yield* Option.match(cut.changed, {
										onNone: () => queries.listItems,
										onSome: queries.itemsOf
									})
									return Tuple.make(next, [
										NotesEvent.make({
											// The changed notes no longer listed.
											removed: Option.match(cut.changed, {
												onNone: Array.empty<NoteId>,
												onSome: Array.difference(Array.map(items, Struct.get('id')))
											}),
											reset: Option.isNone(cut.changed),
											upserted: Array.map(items, tileOf),
											version
										})
									])
								})
							)
					),
					Stream.mapError(asStorageNotesError),
					Stream.withSpan('Notes.events', {attributes: {'rpc.stream': true}})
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
					Effect.gen(function* () {
						const page = yield* queries.page({cursor: input.cursor, limit: input.limit, ...search})
						const items = yield* queries.itemsOf(Array.map(page.cursors, Struct.get('id')))
						return {items, page, total: (yield* queries.countMatching(search)).count}
					}),
					sql.withTransaction,
					asNotesError
				)
				// A page ends at its last note even when that one could not be read, so the next page never repeats or skips one.
				return {
					items: read.items,
					next: Option.filter(Array.last(read.page.cursors), () => read.page.more),
					total: read.total
				}
			})
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
