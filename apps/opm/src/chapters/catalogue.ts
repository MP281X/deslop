import {
	Predicate,
	Struct,
	Array,
	Effect,
	Function,
	Option,
	Result,
	Schedule,
	Schema,
	SchemaGetter,
	Stream,
	Tuple,
	pipe
} from 'effect'

import {Digest} from 'effect/crypto'
import {Reactivity} from 'effect/reactivity'
import type {SqlError} from 'effect/sql'
import {SqlClient, SqlSchema} from 'effect/sql'

import {listEvents} from '@deslop/runtime/shared/list'
import type {ListEvent} from '@deslop/runtime/shared/list'

import {
	Chapter,
	CatalogueEvent,
	ChapterEntry,
	ChapterIdentity,
	ChapterNumber,
	ChaptersError,
	Manifest,
	ProgressPoint,
	ReadingChapter,
	ReadingError,
	ReadingPosition,
	Position,
	keyOf
} from './contract.ts'
import type {ChapterKey, ReadingSave} from './contract.ts'
import {reduceChapters} from './shared.ts'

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

export const makeCatalogue = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient
	const reactivity = yield* Reactivity.Reactivity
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
	const places = sql`SELECT * FROM ${sql(ReadingPosition.table)}`.pipe(
		Effect.flatMap(readable(ReadingPosition.select)),
		Effect.mapBoth({
			onFailure: readError,
			onSuccess: Array.map(row =>
				ProgressPoint.make({
					key: keyOf(row),
					readAt: row.readAt,
					reading: Position.make(Struct.pick(row, ['done', 'page']))
				})
			)
		})
	)

	// Taken where the chapter still has the page and stands at a place this one was read over, or at this very one, whose answer was lost.
	const take = SqlSchema.findOneOption({
		Request: Schema.Struct({...ReadingPosition.insert.fields, over: Schema.Array(ReadingPosition.fields.readAt)}),
		Result: ChapterIdentity,
		execute: row => sql`
			INSERT INTO reading (series, number, done, page, readAt)
			SELECT series, number, ${row.done}, ${row.page}, ${row.readAt} FROM chapters
			WHERE series = ${row.series} AND number = ${row.number} AND json_array_length(pages) > ${row.page}
			ON CONFLICT (series, number) DO UPDATE SET done = excluded.done, page = excluded.page, readAt = excluded.readAt
			WHERE reading.readAt IN ${sql.in(row.over)}
			RETURNING series, number
		`
	})

	return {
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
				Stream.map(row => {
					const found = Option.getOrUndefined(row)
					if (Predicate.isUndefined(found)) return Manifest.cases.Missing.make({key})
					const pages = Option.getOrUndefined(Schema.decodeOption(ManifestPages)(found.pages))
					if (Predicate.isUndefined(pages)) return Manifest.cases.Missing.make({key})
					return Manifest.cases.Selected.make({
						chapter: ReadingChapter.make({number: found.number, pages, series: found.series}),
						key,
						revision: found.revisedAt
					})
				}),
				Stream.changes
			)
		},
		progress: sql.reactive(['reading'], places),
		write: Effect.fn('Chapters.write')(function* (save: ReadingSave) {
			yield* Effect.annotateCurrentSpan({chapter: save.key.number, series: save.key.series})
			return yield* pipe(
				take({
					done: save.reading.done,
					number: save.key.number,
					over: [...save.over, save.readAt],
					page: save.reading.page,
					readAt: save.readAt,
					series: save.key.series
				}),
				taken => reactivity.mutation(['reading'], taken),
				Effect.mapBoth({
					onFailure: cause =>
						ReadingError.make({cause: Option.some(cause), message: 'The reading position could not be saved.'}),
					onSuccess: Option.isSome
				})
			)
		})
	}
})
