import {
	Array,
	Boolean,
	Cache,
	Context,
	Duration,
	Effect,
	Exit,
	Function,
	HashSet,
	Layer,
	MutableHashMap,
	Option,
	Schema,
	Stream,
	Struct,
	pipe
} from 'effect'

import {Digest} from 'effect/crypto'
import {Reactivity} from 'effect/reactivity'
import {SqlClient} from 'effect/sql'

import type {UserId} from '@deslop/runtime/shared/auth'

import type {Query} from './queries.ts'
import {listingQueries} from './queries.ts'

import {saveState} from '#activities/contract.ts'
import {queryWords} from '#notes/content.ts'
import {NoteDestination, NoteDetail, NoteItem, NotesCursor, NotesError} from '#notes/contract.ts'
import type {NotesEvent, NoteChangeVersion, NoteId} from '#notes/contract.ts'
import {Runs} from '#notes/runs.ts'
import {Notes, missing} from '#notes/server.ts'
import {coverPath} from '#notes/shared.ts'
import {asNotesError, asStorageNotesError} from '#notes/writes.ts'
import {Sources} from '#sources/server.ts'

const NO_PICTURE = NotesError.make({message: 'This note has no such picture.'})

// A source that failed is asked again soon.
function lifetime<A, E>(exit: Exit.Exit<A, E>) {
	return Boolean.match(Exit.isSuccess(exit), {
		onFalse: Function.constant(Duration.seconds(10)),
		onTrue: Function.constant(Duration.minutes(5))
	})
}

function cut(version: Option.Option<number>, ...events: NotesEvent[]) {
	return [version, events] as const
}

export class Listing extends Context.Service<Listing>()('@deslop/stash/listing/server/Listing', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const sources = yield* Sources
		const notes = yield* Notes
		const runs = yield* Runs
		const digest = yield* Digest.Digest
		const reactivity = yield* Reactivity.Reactivity
		const galleryGenerations = MutableHashMap.empty<string, number>()
		// The server keeps no pictures on disk: what a post shows is read from its source when a note opens and held in memory for a few minutes, so the phone's requests for its pictures share one read.
		const lists = yield* Cache.makeWith(
			Effect.fnUntraced(function* (link: string) {
				const generation = pipe(galleryGenerations, MutableHashMap.get(link), Option.getOrElse(Function.constant(0)))
				const links = yield* sources.photos(link)
				return {
					generation,
					links,
					revision: yield* digest.digestHex(
						Digest.sha256,
						new TextEncoder().encode(Array.join([`${generation}`, ...links], '\n'))
					)
				}
			}),
			{capacity: 32, timeToLive: lifetime}
		)
		// A residential exit is sometimes offline, so a picture gets two more tries, each from another address.
		const pictures = yield* Cache.makeWith(
			(key: {readonly url: string; readonly revision: string}) =>
				Effect.retry(sources.image(key.url), {times: 2, while: error => error.reason === 'Unreachable'}),
			{capacity: 32, timeToLive: lifetime}
		)
		const queries = listingQueries(sql)
		const compareDetails = Schema.toEquivalence(NoteDetail)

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
			detail: (id: NoteId) =>
				pipe(
					sql.reactive(
						{noteDetail: [id], noteRetirements: []},
						sql.withTransaction(
							Effect.flatMap(
								queries.findDetail(id),
								Option.match({
									onNone: () => notes.destination(id),
									onSome: row =>
										Effect.succeed<NoteDetail>(
											NoteDetail.cases.Present.make({
												body: row.body,
												item: NoteItem.make(
													pipe(
														notes.problem(id),
														Option.filter(() => row.status === 'organizing'),
														Option.match({
															onNone: () => Struct.pick(row, Struct.keys(NoteItem.fields)),
															onSome: error => ({
																...Struct.pick(row, Struct.keys(NoteItem.fields)),
																issue: Option.some(error),
																status: 'failed' as const
															})
														})
													)
												),
												savedText: row.savedText
											})
										)
								})
							)
						)
					),
					Stream.changesWith(compareDetails),
					Stream.mapError(asStorageNotesError),
					Stream.withSpan('Notes.detail', {attributes: {'rpc.stream': true}})
				),
			events: events(),
			// Hydrate independently of the selected-note stream. Only the note's current, checked source may fill its gallery.
			gallery: (id: NoteId, source: string) =>
				pipe(
					sql.reactive(
						{noteDetail: [id], stashGallery: [source]},
						Effect.gen(function* () {
							const note = pipe(
								yield* asNotesError(queries.findMedia(id)),
								Option.filter(found => Option.contains(found.url, source)),
								Option.getOrUndefined
							)
							if (note === undefined) return []
							const gallery = yield* Cache.get(lists, source)
							const paths = Array.map(
								gallery.links,
								(_, index) => `/api/notes/${id}/media/${gallery.revision}/${index}`
							)
							// Keep the cover on open. Regenerate can show a fresh first slide without changing the saved cover.
							const cover = coverPath({coverRevision: note.coverRevision, id})
							if (gallery.generation !== 0 || cover === undefined || Array.isReadonlyArrayEmpty(paths)) return paths
							return [cover, ...Array.drop(paths, 1)]
						})
					),
					Stream.changesWith(Schema.toEquivalence(Schema.Array(Schema.String))),
					Stream.withSpan('Listing.gallery', {attributes: {'rpc.stream': true}})
				),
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
			mediaFile: Effect.fn('Listing.mediaFile')(
				function* (id: NoteId, revision: string, index: number) {
					const note = yield* pipe(queries.findMedia(id), asNotesError, Effect.flatMap(Effect.fromOption))
					const link = yield* Effect.fromOption(note.url)
					const gallery = yield* Cache.get(lists, link)
					// A stale picture request can be the first to rediscover the gallery after an eviction.
					if (gallery.revision !== revision) {
						yield* reactivity.invalidate({stashGallery: [link]})
						return yield* NO_PICTURE
					}
					const image = pipe(
						gallery.links,
						Array.get(index),
						Effect.fromOption,
						Effect.flatMap(url => Cache.get(pictures, {revision, url}))
					)
					const cover = Option.getOrUndefined(note.coverRevision)
					if (gallery.generation === 0 || index !== 0 || cover === undefined) return yield* image
					return yield* Effect.catchTag(image, 'NotesError', () => notes.image(id, cover))
				},
				Effect.catchTag('NoSuchElementError', () => Effect.fail(NO_PICTURE))
			),
			regenerate: Effect.fn('Listing.regenerate')(function* (user: UserId, id: NoteId) {
				yield* notes.regenerate(user, id)
				const found = yield* Effect.map(
					asNotesError(queries.findMedia(id)),
					Option.flatMap(note => note.url)
				)
				for (const source of Option.toArray(found)) {
					MutableHashMap.modifyAt(galleryGenerations, source, prior =>
						Option.some(1 + Option.getOrElse(prior, Function.constant(0)))
					)
					yield* Cache.invalidate(lists, source)
					yield* reactivity.invalidate({stashGallery: [source]})
				}
			}),
			// The capture id follows a shortened link into the existing note when the resolver joins them.
			saveActivity: (id: NoteId) =>
				Stream.changes(
					sql.reactive(
						['notes', 'stashProgress'],
						pipe(
							Effect.gen(function* () {
								return Option.map(
									yield* Option.match(yield* notes.findNote(id), {
										onNone: () =>
											Effect.flatMap(
												notes.destination(id),
												NoteDestination.match({
													Joined: result => Effect.asSome(notes.get(result.into)),
													Missing: () => Effect.fail(missing),
													Removed: () => Effect.succeedNone
												})
											),
										onSome: Effect.succeedSome
									}),
									current => {
										const state = saveState(current)
										if (state.status !== 'organizing') return state
										if (Option.isSome(notes.problem(current.id))) return {...state, status: 'failed' as const}
										return Option.match(runs.trackedOf(current.id), {
											onNone: () => state,
											onSome: transcription => ({...state, ...transcription})
										})
									}
								)
							}),
							sql.withTransaction,
							asNotesError
						)
					)
				),
			search: (query: string) => events(queryWords(query))
		}
	})
}) {
	static readonly layer = Layer.provide(Layer.effect(this, this.make), Digest.layerWebCrypto)
}
