import {
	DateTime,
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
	Schedule,
	Schema,
	SchemaGetter,
	Semaphore,
	Stream,
	SubscriptionRef,
	Tuple,
	flow,
	pipe
} from 'effect'

import {Digest, SecureRandom} from 'effect/crypto'
import type {SqlError} from 'effect/sql'
import {SqlClient, SqlSchema} from 'effect/sql'

import {listEvents} from '@deslop/runtime/shared/list'
import type {ListEvent} from '@deslop/runtime/shared/list'

import {
	Chapter,
	CatalogueEvent,
	ProgressEvent,
	ChapterEntry,
	ChapterIdentity,
	ChapterNumber,
	ChaptersError,
	Manifest,
	ProgressPoint,
	ProgressVersion,
	ReadingChapter,
	ReadingError,
	ReadingIntent,
	ReadingPosition,
	ReadingWrite,
	Position,
	keyOf,
	readingAt
} from './contract.ts'
import type {ChapterKey, ReadingSave} from './contract.ts'
import {Progress, reduceChapters} from './shared.ts'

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

export type EntriesJson = typeof EntriesJson.Type
export const EntriesJson = Schema.fromJsonString(Schema.Array(ChapterEntry))

// The rows that still decode and name a chapter. A broken one is left out and logged, so it never takes the rest of the list with it.
export function readable<Row extends Schema.ConstraintDecoder<{readonly number: ChapterNumber}>>(row: Row) {
	return Effect.fnUntraced(function* (rows: readonly unknown[]) {
		const read = Array.separate(
			Array.map(rows, item =>
				Result.filterOrFail(
					Schema.decodeUnknownResult(row)(item),
					found => Schema.is(ChapterNumber)(found.number),
					found => `${found.number} names no chapter`
				)
			)
		)
		if (Array.isReadonlyArrayNonEmpty(read[1])) {
			yield* Effect.logWarning(`Left out ${read[1].length} unreadable rows`, read[1][0])
		}
		return read[0]
	})
}

function readError(cause: SqlError.SqlError | Schema.SchemaError) {
	return ChaptersError.make({cause: Option.some(cause), message: 'The chapter storage failed.'})
}

// A reader that holds the revision before or after the last change is sent that change or nothing; any other is sent the list.
export function catalogueEvent(
	held: Option.Option<string>,
	current: {
		readonly change: ListEvent<ChapterEntry, ChapterKey>
		readonly entries: readonly ChapterEntry[]
		readonly previous: string
		readonly revision: string
	}
) {
	const unchanged = {removed: [], reset: false, upserted: []}
	const whole = {removed: [], reset: true, upserted: current.entries}
	const step = Option.contains(held, current.previous) ? current.change : whole
	return CatalogueEvent.make({
		...(Option.contains(held, current.revision) ? unchanged : step),
		revision: current.revision
	})
}

// Every point carries the version that set it, so a reader is sent the points after the version it holds. A restart starts the versions again under a new epoch.
export function progressEvent(held: Option.Option<ProgressVersion>, current: Progress) {
	const since = pipe(
		held,
		Option.filter(found => found.epoch === current.epoch),
		Option.map(Struct.get('version'))
	)
	return ProgressEvent.make({
		epoch: current.epoch,
		reset: Option.isNone(since),
		upserted: pipe(
			HashMap.values(current.positions),
			Array.fromIterable,
			Array.filter(point => !Option.exists(since, version => point.version <= version))
		),
		version: current.version
	})
}

// When a place was read: now, or when the iPhone that kept it says. Never before its chapter was last read, nor in the future.
export function readTime(intent: ReadingIntent, now: DateTime.Utc, before: ProgressPoint['readAt']) {
	const at = pipe(
		Option.liftPredicate(intent, ReadingIntent.isAnyOf(['Resume'])),
		Option.flatMap(Struct.get('readAt')),
		Option.getOrElse(Function.constant(now))
	)
	return DateTime.min(
		now,
		Option.match(before, {onNone: Function.constant(at), onSome: last => DateTime.max(at, last)})
	)
}

export const makeCatalogue = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient
	const digest = yield* Digest.Digest
	const listCatalogue = Effect.flatMap(
		sql`
			SELECT series, number, title, postedAt,
				CASE WHEN json_valid(pages) THEN
					CASE WHEN json_type(pages, '$[0]') = 'text' THEN NULLIF(json_extract(pages, '$[0]'), '') END
				END AS cover,
				CASE WHEN json_valid(pages) THEN json_array_length(pages) ELSE 0 END AS pageCount
			FROM chapters ORDER BY number DESC, series
		`,
		readable(EntryRow)
	)
	// The list, the change that led to it and the revision on either side. Its content names a revision, so one a reader kept through a server restart still matches.
	const catalogue = yield* listEvents(
		Stream.mapError(sql.reactive(['chapters'], listCatalogue), readError),
		keyOf
	).pipe(
		Stream.mapAccumEffect(
			() => ({entries: Array.empty<ChapterEntry>(), revision: ''}),
			Effect.fnUntraced(function* (before, change: ListEvent<ChapterEntry, ChapterKey>) {
				const entries = reduceChapters(before.entries, change)
				const text = yield* Effect.mapError(Schema.encodeEffect(EntriesJson)(entries), readError)
				const revision = yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(text))
				return Tuple.make({entries, revision}, [{change, entries, previous: before.revision, revision}])
			})
		),
		Stream.share({capacity: 1, replay: 1, strategy: 'sliding'})
	)
	// One reader stays on the list, so a connection finds it read. A failed read lets it go, and the next one reads it afresh.
	// oxlint-disable-next-line @deslop/lint/every-so-often -- One reader that never ends, started again only when a read fails.
	yield* Stream.runDrain(catalogue).pipe(
		Effect.ignore({log: 'Warn', message: 'The chapters could not be read'}),
		Effect.repeat(Schedule.spaced('1 second')),
		Effect.forkScoped
	)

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

	const positions = yield* sql`SELECT * FROM ${sql(ReadingPosition.table)}`.pipe(
		Effect.flatMap(readable(ReadingPosition.select)),
		Effect.mapError(readError)
	)
	// An Unread leaves its chapter's point without a position, so the version a reader saw stays comparable until the next restart.
	const epoch = yield* Effect.sync(() => SecureRandom.uuidV4Unsafe())
	const progress = yield* SubscriptionRef.make(
		Progress.make({
			epoch,
			positions: HashMap.fromIterable(
				Array.map(positions, position => {
					const key = keyOf(position)
					const reading = Option.some(Position.make({done: position.done, page: position.page}))
					return Tuple.make(key, ProgressPoint.make({key, readAt: position.readAt, reading, version: 0}))
				})
			),
			version: 0
		})
	)

	const permit = Semaphore.makeUnsafe(1)
	const upsert = SqlSchema.void({
		Request: ReadingPosition.insert,
		execute: row =>
			sql`INSERT INTO ${sql(ReadingPosition.table)} ${sql.insert(row)} ON CONFLICT (series, number) DO UPDATE SET done = excluded.done, page = excluded.page, readAt = excluded.readAt`
	})
	const forget = SqlSchema.void({
		Request: ChapterIdentity,
		execute: chapter =>
			sql`DELETE FROM ${sql(ReadingPosition.table)} WHERE series = ${chapter.series} AND number = ${chapter.number}`
	})

	return {
		// The newest first list and where each chapter stands, for a caller that reads them once.
		current: Effect.catchTag(
			Effect.gen(function* () {
				const listed = yield* Effect.flatMap(Stream.runHead(catalogue), Effect.fromOption)
				const saved = yield* SubscriptionRef.get(progress)
				return {entries: listed.entries, epoch, positions: saved.positions}
			}),
			'NoSuchElementError',
			cause => Effect.fail(ChaptersError.make({cause: Option.some(cause), message: 'The chapters could not be read.'}))
		),
		events: (request: {readonly held: Option.Option<string>}) =>
			catalogue.pipe(
				Stream.buffer({capacity: 1, strategy: 'sliding'}),
				Stream.mapAccum(
					() => request.held,
					(held, current) => Tuple.make(Option.some(current.revision), [catalogueEvent(held, current)])
				)
			),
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
		progress: (request: {readonly held: Option.Option<ProgressVersion>}) =>
			SubscriptionRef.changes(progress).pipe(
				Stream.buffer({capacity: 1, strategy: 'sliding'}),
				Stream.mapAccum(
					() => request.held,
					(held, snapshot) => {
						const event = progressEvent(held, snapshot)
						return Tuple.make(Option.some(ProgressVersion.make(snapshot)), [event])
					}
				)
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
				if (!Equal.equals(save.base, base)) return ReadingWrite.cases.Stale.make({base, reading: before})
				const reading = yield* Effect.mapBoth(readPageCount(chapter), {
					onFailure: cause => ReadingError.make({cause: Option.some(cause), message: 'The chapter is unavailable.'}),
					onSuccess: flow(
						Option.flatMap(Struct.get('pageCount')),
						Option.match({
							onNone: () => Result.fail('The chapter is unavailable.'),
							onSome: pages =>
								Result.mapError(
									Position.commit(save.intent, pages, before),
									Function.constant('The chapter’s pages changed before this page could be saved.')
								)
						})
					)
				})
				if (Result.isFailure(reading)) {
					// A kept place whose chapter or page is gone is outdated, not a problem to report or to try again.
					if (ReadingIntent.isAnyOf(['Resume'])(save.intent)) {
						return ReadingWrite.cases.Stale.make({base, reading: before})
					}
					return yield* ReadingError.make({message: reading.failure})
				}
				const last = Option.flatMap(Option.fromUndefinedOr(point), Struct.get('readAt'))
				const readAt = Option.some(readTime(save.intent, yield* DateTime.now, last))
				// A page turned to again was read later. A Finish or a mark that changes nothing is no commit, which would outdate a place kept elsewhere.
				const read = ReadingIntent.isAnyOf(['Resume', 'Turn'])(save.intent) && !Equal.equals(readAt, last)
				if (Equal.equals(reading.success, before) && !read) {
					return ReadingWrite.cases.Saved.make({base})
				}
				yield* pipe(
					reading.success,
					Option.match({
						onNone: () => forget(chapter),
						onSome: position =>
							upsert(ReadingPosition.make(Struct.assign(chapter, {done: position.done, page: position.page, readAt})))
					}),
					Effect.mapError(cause =>
						ReadingError.make({cause: Option.some(cause), message: 'The reading position could not be saved.'})
					)
				)
				// A committed point and its version refer to the same commit.
				const version = Number.increment(current.version)
				const next = ProgressPoint.make({key, readAt, reading: reading.success, version})
				yield* SubscriptionRef.set(
					progress,
					Progress.make({epoch, positions: HashMap.set(current.positions, key, next), version})
				)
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
