import {
	Number,
	Predicate,
	Struct,
	Array,
	Effect,
	Equal,
	Function,
	HashMap,
	Option,
	Result,
	Schema,
	SchemaGetter,
	Semaphore,
	Stream,
	SubscriptionRef,
	Tuple,
	pipe
} from 'effect'

import {SecureRandom} from 'effect/crypto'
import type {SqlError} from 'effect/sql'
import {SqlClient, SqlSchema} from 'effect/sql'

import {listEvents} from '@deslop/runtime/shared/list'

import {
	Chapter,
	CatalogueEvent,
	ProgressEvent,
	ChapterEntry,
	ChapterIdentity,
	ChaptersError,
	Manifest,
	ProgressPoint,
	ProgressVersion,
	ReadingChapter,
	ReadingError,
	ReadingPosition,
	ReadingWrite,
	Position,
	keyOf,
	readingAt
} from './contract.ts'
import type {ReadingSave} from './contract.ts'

export type EntryRow = typeof EntryRow.Type
export const EntryRow = Schema.Struct({
	...ChapterEntry.fields,
	cover: Schema.OptionFromNullOr(Schema.String),
	postedAt: Chapter.select.fields.postedAt
}).pipe(
	Schema.decodeTo(Schema.toType(ChapterEntry), {
		decode: SchemaGetter.transform(row => ChapterEntry.make(row)),
		encode: SchemaGetter.transform(Function.identity)
	})
)

export class ManifestRow extends Schema.Class<ManifestRow, {readonly brand: unique symbol}>('opm/ManifestRow')({
	...ChapterIdentity.fields,
	pages: Schema.String,
	revisedAt: Chapter.select.fields.revisedAt
}) {}

export type ManifestPages = typeof ManifestPages.Type
export const ManifestPages = Schema.fromJsonString(ReadingChapter.fields.pages)

function readError(cause: SqlError.SqlError | Schema.SchemaError) {
	return ChaptersError.make({cause: Option.some(cause), message: 'The chapter storage failed.'})
}

export const makeCatalogue = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient
	const listCatalogue = SqlSchema.findAll({
		Request: Schema.Void,
		Result: EntryRow,
		execute: () => sql`
			SELECT series, number, title, postedAt,
				CASE WHEN json_valid(pages) THEN
					CASE WHEN json_type(pages, '$[0]') = 'text' THEN NULLIF(json_extract(pages, '$[0]'), '') END
				END AS cover,
				CASE WHEN json_valid(pages) THEN json_array_length(pages) ELSE 0 END AS pageCount
			FROM chapters ORDER BY number DESC, series
		`
	})
	const catalogue = yield* sql
		.reactive(['chapters'], listCatalogue())
		.pipe(Stream.mapError(readError), Stream.share({capacity: 1, replay: 1, strategy: 'sliding'}))

	const readManifest = SqlSchema.findOneOption({
		Request: ChapterIdentity,
		Result: ManifestRow,
		execute: chapter => sql`
			SELECT series, number, pages, revisedAt FROM chapters
			WHERE series = ${chapter.series} AND number = ${chapter.number}
		`
	})
	// A manifest's page count without decoding its URLs; invalid or empty pages read as none.
	const readPageCount = SqlSchema.findOneOption({
		Request: ChapterIdentity,
		Result: Schema.Struct({pageCount: Schema.OptionFromNullOr(Schema.Natural)}),
		execute: chapter => sql`
			SELECT CASE
				WHEN json_valid(pages) AND json_type(pages) = 'array'
					AND json_array_length(pages) > 0
					AND NOT EXISTS (SELECT 1 FROM json_each(pages) WHERE json_each.type <> 'text' OR json_each.value = '')
				THEN json_array_length(pages)
			END AS pageCount
			FROM chapters
			WHERE series = ${chapter.series} AND number = ${chapter.number}
		`
	})

	const positions = yield* Effect.mapError(
		SqlSchema.findAll({
			Request: Schema.Void,
			Result: ReadingPosition,
			execute: () => sql`SELECT * FROM ${sql(ReadingPosition.table)}`
		})(),
		readError
	)
	// An Unread leaves its chapter's point without a position, so the version a reader saw stays comparable until the next restart.
	const progress = yield* SubscriptionRef.make({
		last: Option.none<ProgressPoint>(),
		positions: HashMap.fromIterable(
			Array.map(positions, position => {
				const key = keyOf(position)
				const reading = Option.some(Position.make({done: position.done, page: position.page}))
				return Tuple.make(key, ProgressPoint.make({key, reading, version: 0}))
			})
		),
		version: 0
	})
	const epoch = yield* Effect.sync(() => SecureRandom.uuidV4Unsafe())

	const permit = Semaphore.makeUnsafe(1)
	const upsert = SqlSchema.void({
		Request: ReadingPosition.insert,
		execute: row =>
			sql`INSERT INTO ${sql(ReadingPosition.table)} ${sql.insert(row)} ON CONFLICT (series, number) DO UPDATE SET done = excluded.done, page = excluded.page`
	})
	const forget = SqlSchema.void({
		Request: ChapterIdentity,
		execute: chapter =>
			sql`DELETE FROM ${sql(ReadingPosition.table)} WHERE series = ${chapter.series} AND number = ${chapter.number}`
	})

	return {
		events: Stream.map(listEvents(catalogue, keyOf), event => CatalogueEvent.make(event)),
		manifest: (chapter: ChapterIdentity) => {
			const key = keyOf(chapter)
			return sql.reactive([ChapterIdentity.format(chapter)], readManifest(chapter)).pipe(
				Stream.mapError(readError),
				Stream.mapEffect(
					Effect.fnUntraced(function* (row) {
						const saved = yield* SubscriptionRef.get(progress)
						const found = Option.getOrUndefined(row)
						if (Predicate.isUndefined(found)) return Manifest.cases.Missing.make({key})
						const pages = Option.getOrUndefined(Schema.decodeOption(ManifestPages)(found.pages))
						if (Predicate.isUndefined(pages)) return Manifest.cases.Missing.make({key})
						const point = Option.getOrUndefined(HashMap.get(saved.positions, key))
						return Manifest.cases.Selected.make({
							chapter: ReadingChapter.make({
								base: ProgressVersion.make({epoch, version: point?.version ?? 0}),
								number: found.number,
								pages,
								reading: readingAt(saved.positions, key),
								series: found.series
							}),
							key,
							revision: found.revisedAt
						})
					})
				),
				Stream.changes
			)
		},
		progress: SubscriptionRef.changes(progress).pipe(
			Stream.buffer({capacity: 1, strategy: 'sliding'}),
			Stream.mapAccum(Function.constant(-1), (previous, snapshot) => {
				const reset = previous < 0 || Number.increment(previous) !== snapshot.version
				const upserted = reset ? Array.fromIterable(HashMap.values(snapshot.positions)) : Option.toArray(snapshot.last)
				return Tuple.make(snapshot.version, [ProgressEvent.make({epoch, reset, upserted, version: snapshot.version})])
			})
		),
		write: Effect.fn('Chapters.write')(
			function* (save: ReadingSave) {
				const chapter = save.intent.chapter
				const key = keyOf(chapter)
				const current = yield* SubscriptionRef.get(progress)
				const point = Option.getOrUndefined(HashMap.get(current.positions, key))
				const before = readingAt(current.positions, key)
				const base = ProgressVersion.make({epoch, version: point?.version ?? 0})
				// Another reader's commit is not the base this intent was decided against.
				if (!Equal.equals(save.base, base)) return ReadingWrite.cases.Stale.make({base})
				const count = yield* readPageCount(chapter).pipe(
					Effect.flatMap(Effect.fromOption),
					Effect.flatMap(row => Effect.fromOption(row.pageCount)),
					Effect.mapError(cause =>
						ReadingError.make({cause: Option.some(cause), message: 'The chapter is unavailable.'})
					)
				)
				const reading = Position.commit(save.intent, count, before)
				if (Result.isFailure(reading)) {
					return yield* ReadingError.make({message: 'The chapter’s pages changed before this page could be saved.'})
				}
				if (Equal.equals(reading.success, before)) return ReadingWrite.cases.Saved.make({base})
				yield* pipe(
					reading.success,
					Option.match({
						onNone: () => forget(chapter),
						onSome: position =>
							upsert(ReadingPosition.make(Struct.assign(chapter, {done: position.done, page: position.page})))
					}),
					Effect.mapError(cause =>
						ReadingError.make({cause: Option.some(cause), message: 'The reading position could not be saved.'})
					)
				)
				// A committed point and its version refer to the same commit.
				const version = Number.increment(current.version)
				const next = ProgressPoint.make({key, reading: reading.success, version})
				yield* SubscriptionRef.set(progress, {
					last: Option.some(next),
					positions: HashMap.set(current.positions, key, next),
					version
				})
				return ReadingWrite.cases.Saved.make({base: ProgressVersion.make({epoch, version})})
			},
			(effect, save) =>
				Effect.andThen(
					Effect.annotateCurrentSpan({
						chapter: save.intent.chapter.number,
						intent: save.intent._tag,
						series: save.intent.chapter.series
					}),
					permit.withPermit(Effect.uninterruptible(effect))
				)
		)
	}
})
