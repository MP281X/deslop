import {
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

import {round} from '@deslop/runtime/server/rounds'
import {sharedRead} from '@deslop/runtime/server/shared-read'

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
import type {ReadingSave} from './contract.ts'

export const EntryRow = Schema.Struct({
	...ChapterEntry.fields,
	cover: Schema.OptionFromNullOr(Schema.String),
	gone: Schema.fromJsonString(Schema.Array(Schema.String)),
	postedAt: Chapter.select.fields.postedAt
}).pipe(
	Schema.decodeTo(Schema.toType(ChapterEntry), {
		decode: SchemaGetter.transform(row =>
			ChapterEntry.make({...row, cover: Option.filter(row.cover, cover => !Array.contains(row.gone, cover))})
		),
		encode: SchemaGetter.transform(Function.identity)
	})
)

export class ManifestRow extends Schema.Class<ManifestRow, {readonly brand: unique symbol}>('opm/ManifestRow')({
	pages: Schema.fromJsonString(ReadingChapter.fields.pages)
}) {}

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

function storageError(cause: SqlError.SqlError | Schema.SchemaError) {
	return ChaptersError.make({cause: Option.some(cause), message: 'The chapter storage failed.'})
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
				(
					SELECT json_group_array(page.value) FROM json_each(CASE WHEN json_valid(pages) THEN pages ELSE '[]' END) AS page
					JOIN gone_pages ON gone_pages.src = page.value
				) AS gone,
				CASE WHEN json_valid(pages) THEN json_array_length(pages) ELSE 0 END AS pageCount
			FROM chapters ORDER BY number DESC, series
		`,
		readable(EntryRow)
	)
	// The list and the revision its content names, so one a reader kept through a server restart still matches.
	const catalogue = yield* sql
		.reactive(['chapters'], round('Catalogue.read', {changed: Function.constFalse}, listCatalogue))
		.pipe(
			Stream.mapEffect(
				Effect.fnUntraced(function* (entries) {
					const text = yield* Schema.encodeEffect(EntriesJson)(entries)
					return {entries, revision: yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(text))}
				})
			),
			Stream.mapError(storageError),
			Stream.changesWith((before, after) => before.revision === after.revision),
			sharedRead
		)
	// One reader stays on the list, so a connection finds it read. A failed read lets it go, and the next one reads it afresh.
	// oxlint-disable-next-line @deslop/lint/every-so-often -- One reader that never ends, started again only when a read fails.
	yield* Stream.runDrain(catalogue).pipe(
		Effect.ignore({log: 'Warn', message: 'The chapters could not be read'}),
		Effect.repeat(Schedule.spaced('1 second')),
		Effect.forkScoped
	)

	const places = sql`SELECT * FROM ${sql(ReadingPosition.table)}`.pipe(
		Effect.flatMap(readable(ReadingPosition.select)),
		Effect.mapBoth({
			onFailure: storageError,
			onSuccess: Array.map(row =>
				ProgressPoint.make({
					key: keyOf(row),
					readAt: row.readAt,
					reading: Position.make(Struct.pick(row, ['done', 'page']))
				})
			)
		})
	)

	// Taken where the chapter stands at a place this one was read over, or at this very one, whose answer was lost. A chapter repaired with fewer pages is at its last.
	const take = SqlSchema.findOneOption({
		Request: Schema.Struct({...ReadingPosition.insert.fields, over: Schema.Array(ReadingPosition.fields.readAt)}),
		Result: ChapterIdentity,
		execute: row => sql`
			INSERT INTO reading (series, number, done, page, readAt)
			SELECT series, number, ${row.done}, min(${row.page}, json_array_length(pages) - 1), ${row.readAt} FROM chapters
			WHERE series = ${row.series} AND number = ${row.number} AND json_array_length(pages) > 0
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
					(held, current) =>
						Tuple.make(Option.some(current.revision), [
							CatalogueEvent.make({
								entries: Option.liftPredicate(current.entries, () => !Option.contains(held, current.revision)),
								revision: current.revision
							})
						])
				)
			),
		manifest: (chapter: ChapterIdentity) => {
			const key = keyOf(chapter)
			const row = sql`SELECT pages FROM chapters WHERE series = ${chapter.series} AND number = ${chapter.number}`
			return sql.reactive([ChapterIdentity.format(chapter)], row).pipe(
				Stream.mapError(storageError),
				Stream.map(rows =>
					// A chapter whose stored pages are broken is as good as missing.
					Option.match(Schema.decodeUnknownOption(ManifestRow)(rows[0]), {
						onNone: () => Manifest.cases.Missing.make({key}),
						onSome: found =>
							Manifest.cases.Selected.make({
								chapter: ReadingChapter.make(Struct.assign(found, Struct.pick(chapter, ['number', 'series']))),
								key
							})
					})
				),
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
