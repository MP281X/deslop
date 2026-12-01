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
	String,
	Struct,
	pipe
} from 'effect'

import {Digest} from 'effect/crypto'
import {Reactivity} from 'effect/reactivity'
import {SqlClient, SqlSchema} from 'effect/sql'

import type {UserId} from '@deslop/runtime/shared/auth'

import {saveState} from '#activity/contract.ts'
import {queryWords} from '#notes/content.ts'
import {
	Note,
	NoteChangeVersion,
	NoteDestination,
	NoteDetail,
	NoteId,
	NoteItem,
	NotesCursor,
	NotesError,
	SavedTextLimit
} from '#notes/contract.ts'
import type {NotesEvent} from '#notes/contract.ts'
import {Runs} from '#notes/runs.ts'
import {Notes, asNotesError, asStorageNotesError, missing} from '#notes/server.ts'
import {coverPath} from '#notes/shared.ts'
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

// What the person reads of the notes: the list and its changes, a note's text, and the pictures its post shows.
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
		// The list's columns, named by the model, and the note's tags in the order the AI gave them as one JSON array.
		const itemColumns = sql`${sql.csv(Struct.keys(Struct.omit(NoteItem.insert.fields, ['status'])))},
			CASE WHEN status = 'refreshing' THEN 'organizing' ELSE status END AS status, (
			SELECT json_group_array(tag) FROM (SELECT tag FROM note_tags WHERE noteId = notes.id ORDER BY position)
		) AS tags`

		// Every #tag is one of the note's tags, and every other word is in its texts or tags.
		function matching(query: {readonly tags: readonly string[]; readonly terms: readonly string[]}) {
			return sql.and([
				...Array.map(
					query.tags,
					name => sql`EXISTS (SELECT 1 FROM note_tags WHERE noteId = notes.id AND tag = ${name})`
				),
				...Array.map(
					query.terms,
					term => sql`notes.rowid IN (
					SELECT rowid FROM note_search WHERE note_search MATCH ${`"${String.replaceAll('"', '""')(term)}"*`}
				)`
				)
			])
		}

		const Query = Schema.Struct({tags: Schema.Array(Schema.String), terms: Schema.Array(Schema.String)})
		type Query = typeof Query.Type
		const Search = Schema.UndefinedOr(Query)

		function searchCondition(query?: Query) {
			if (query === undefined) return sql`1`
			if (Array.isReadonlyArrayEmpty(query.tags) && Array.isReadonlyArrayEmpty(query.terms)) return sql`0`
			return matching(query)
		}

		const listItems = SqlSchema.findAll({
			Request: Search,
			Result: NoteItem,
			execute: query =>
				sql`SELECT ${itemColumns} FROM notes WHERE ${searchCondition(query)} ORDER BY createdAt DESC, id DESC`
		})
		const findItem = SqlSchema.findOneOption({
			Request: NoteId,
			Result: NoteItem,
			execute: id => sql`SELECT ${itemColumns} FROM notes WHERE id = ${id}`
		})
		const findDetail = SqlSchema.findOneOption({
			Request: NoteId,
			Result: Schema.Struct({
				...NoteItem.fields,
				body: Note.fields.body,
				savedText: Schema.OptionFromNullOr(Schema.String)
			}),
			execute: id => sql`
				SELECT ${itemColumns}, nullif(body, '') AS body,
					CASE WHEN nullif(body, '') IS NULL
						THEN nullif(substr(text, 1, ${SavedTextLimit}), '') END AS savedText
				FROM notes WHERE id = ${id}
			`
		})
		const findMedia = SqlSchema.findOneOption({
			Request: NoteId,
			Result: Schema.Struct(Struct.pick(Note.fields, ['coverRevision', 'url'])),
			execute: id => sql`SELECT coverRevision, url FROM notes WHERE id = ${id}`
		})
		const latestVersion = SqlSchema.findOne({
			Request: Schema.Void,
			Result: Schema.Struct({version: Schema.Int}),
			execute: () => sql`SELECT coalesce(max(version), 0) AS version FROM ${sql(NoteChangeVersion.table)}`
		})
		const listChanges = SqlSchema.findAll({
			Request: Schema.Int,
			Result: NoteChangeVersion,
			execute: version =>
				sql`SELECT id, version FROM ${sql(NoteChangeVersion.table)} WHERE version > ${version} ORDER BY version`
		})
		const changedItems = SqlSchema.findAll({
			Request: Schema.Struct({ids: Schema.Array(NoteId), query: Search}),
			Result: NoteItem,
			execute: request => sql`
				SELECT ${itemColumns} FROM notes WHERE id IN ${sql.in(request.ids)} AND ${searchCondition(request.query)}
				ORDER BY createdAt DESC, id DESC
			`
		})
		// A page of matching notes, newest first, after the cursor's note.
		const pageItems = SqlSchema.findAll({
			Request: Schema.Struct({...Query.fields, cursor: Schema.OptionFromNullOr(NotesCursor), limit: Schema.Int}),
			Result: NoteItem,
			execute: request => sql`
				SELECT ${itemColumns} FROM notes
				WHERE ${sql.and([
					matching(request),
					...Array.map(
						Array.fromNullishOr(request.cursor),
						// One row-value bound lets SQLite seek the index instead of scanning the newer notes again.
						cursor => sql`(createdAt, id) < (${cursor.createdAt}, ${cursor.id})`
					)
				])}
				ORDER BY createdAt DESC, id DESC
				LIMIT ${request.limit}
			`
		})
		const countMatching = SqlSchema.findOne({
			Request: Query,
			Result: Schema.Struct({count: Schema.Int}),
			execute: query => sql`SELECT count(*) AS count FROM notes WHERE ${matching(query)}`
		})
		// The note just saved, or the one it joined, as the list shows it.
		function savedItem(id: NoteId) {
			return Effect.flatMap(
				asNotesError(findItem(id)),
				Option.match({onNone: () => Effect.fail(missing), onSome: Effect.succeed})
			)
		}
		function mediaLink(id: NoteId) {
			return Effect.map(
				asNotesError(findMedia(id)),
				Option.flatMap(note => note.url)
			)
		}

		function detailRead(id: NoteId) {
			return Effect.flatMap(
				findDetail(id),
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
		}
		const compareDetails = Schema.toEquivalence(NoteDetail)

		// Read one committed cut; the stream advances its cursor only after the transaction succeeds.
		const readCut = Effect.fnUntraced(function* (previous: Option.Option<number>, query?: Query) {
			const changes = yield* Option.match(previous, {
				onNone: () => Effect.succeed(Array.empty<NoteChangeVersion>()),
				onSome: listChanges
			})
			if (Option.isNone(previous)) {
				return cut(yield* Effect.map(latestVersion(), row => Option.some(row.version)), {
					removed: [],
					reset: true,
					upserted: yield* listItems(query)
				})
			}
			if (!Array.isReadonlyArrayNonEmpty(changes)) return cut(previous)
			const items = yield* changedItems({ids: Array.map(changes, row => row.id), query})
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
					sql.reactive({noteDetail: [id], noteRetirements: []}, sql.withTransaction(detailRead(id))),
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
								yield* asNotesError(findMedia(id)),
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
			item: Effect.fn('Listing.item')(savedItem),
			// A page of the notes matching a query, newest first, and how many match in all.
			list: Effect.fn('Listing.list')(function* (input: {
				cursor: Option.Option<NotesCursor>
				limit: number
				query: string
			}) {
				const words = queryWords(input.query)
				// The page and its total come from one short read, so a deletion between them cannot disagree.
				const [found, total] = yield* pipe(
					Effect.all([pageItems({...words, cursor: input.cursor, limit: input.limit + 1}), countMatching(words)], {
						concurrency: 1
					}),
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
					const note = yield* pipe(findMedia(id), asNotesError, Effect.flatMap(Effect.fromOption))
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
				yield* Option.match(yield* mediaLink(id), {
					onNone: () => Effect.void,
					onSome: Effect.fnUntraced(function* (source) {
						MutableHashMap.modifyAt(galleryGenerations, source, prior =>
							Option.some(1 + Option.getOrElse(prior, Function.constant(0)))
						)
						yield* Cache.invalidate(lists, source)
						yield* reactivity.invalidate({stashGallery: [source]})
					})
				})
			}),
			// The capture id follows a shortened link into the existing note when the resolver joins them.
			saveActivity: (id: NoteId) =>
				Stream.changes(
					sql.reactive(
						['notes', 'stashProgress'],
						pipe(
							Effect.gen(function* () {
								const target = yield* Option.match(yield* notes.findNote(id), {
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
								})
								return Option.map(target, current => {
									const state = saveState(current)
									if (state.status !== 'organizing') return state
									if (Option.isSome(notes.problem(current.id))) return {...state, status: 'failed' as const}
									return Option.match(runs.trackedOf(current.id), {
										onNone: () => state,
										onSome: transcription => ({...state, ...transcription})
									})
								})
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
