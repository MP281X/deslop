import {
	Struct,
	Array,
	DateTime,
	Effect,
	Function,
	HashMap,
	Option,
	Order,
	Predicate,
	Schema,
	Stream,
	Tuple,
	pipe
} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {McpFragment, appOnly, appView, renderMcp} from '@deslop/runtime/server/mcp-app'

import {
	ChapterNumber,
	ProgressVersion,
	ReadingSave,
	ChaptersError,
	Reading,
	ReadingError,
	ReadingIntent,
	SERIES_NAMES,
	Series,
	byChapterNumber,
	isNewRelease,
	keyOf,
	newestOpened,
	readingAt,
	Position
} from './contract.ts'
import type {ChapterEntry, ChapterKey, ProgressPoint} from './contract.ts'
import {LATEST, latestView} from './mcp-app.ts'
import {Chapters} from './server.ts'

// A chapter as the model and the page see it: no page or cover links, only where reading stands.
export class ChapterRow extends Schema.Class<ChapterRow, {readonly brand: unique symbol}>('opm/ChapterRow')({
	number: ChapterNumber,
	page: Schema.Natural,
	pages: Schema.Natural,
	posted: Schema.OptionFromOptionalKey(Schema.String),
	reading: Reading,
	series: Series,
	title: Schema.String
}) {}

export class SeriesLatest extends Schema.Class<SeriesLatest, {readonly brand: unique symbol}>('opm/SeriesLatest')({
	latest: Schema.OptionFromOptionalKey(ChapterRow),
	name: Schema.String,
	newer: Schema.Int,
	series: Series
}) {}

export class MarkInput extends Schema.Class<MarkInput, {readonly brand: unique symbol}>('opm/MarkInput')({
	number: ChapterNumber,
	read: Schema.Boolean,
	series: Series
}) {}

export const latestTools = Toolkit.make(
	Tool.make('latest_chapters', {
		description: 'Latest manga and webcomic chapters, reading status and new counts.',
		failure: ChaptersError,
		parameters: Tool.EmptyParams,
		success: Schema.Struct({series: Schema.Array(SeriesLatest)})
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appView(LATEST)),
	Tool.make('recent_chapters', {
		description: 'Each series’ newest chapter and the one to pick up, for the latest chapters page.',
		failure: ChaptersError,
		parameters: Tool.EmptyParams,
		success: McpFragment
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appOnly(LATEST)),
	Tool.make('mark_chapter', {
		description:
			'Mark one chapter read or unread, only when the user asks; unread forgets where reading stood, so it opens from its first page.',
		failure: Schema.Union([ChaptersError, ReadingError]),
		parameters: MarkInput,
		success: Schema.Struct({...ChapterRow.fields, newer: Schema.Int})
	})
		.annotate(Tool.Destructive, false)
		.annotate(Tool.Idempotent, true)
		.annotate(Tool.Strict, true)
)

// The catalogue with where reading stands, newest first within each series.
export function chapterRows(entries: readonly ChapterEntry[], positions: HashMap.HashMap<ChapterKey, ProgressPoint>) {
	return pipe(
		entries,
		Array.sort(Order.flip(byChapterNumber)),
		Array.map(entry => {
			const reading = readingAt(positions, keyOf(entry))
			return ChapterRow.make({
				number: entry.number,
				page: Option.match(reading, {onNone: Function.constant(0), onSome: position => position.page}),
				pages: entry.pageCount,
				posted: Option.map(entry.postedAt, DateTime.formatIso),
				reading: Position.reading(reading),
				series: entry.series,
				title: entry.title
			}) satisfies ChapterRow
		})
	)
}

// Each series newest first; a chapter counts as new only while unread and newer than the newest one opened, as the shelf highlights it.
export function latestOf(rows: readonly ChapterRow[]) {
	const bySeries = Array.groupBy(rows, Struct.get('series'))
	return Array.map(Series.literals, series => {
		const own = bySeries[series] ?? Array.empty<ChapterRow>()
		const opened = newestOpened(
			pipe(
				own,
				Array.filter(row => row.reading !== 'unread'),
				Array.map(Struct.get('number'))
			)
		)
		return SeriesLatest.make({
			latest: Array.head(own),
			name: SERIES_NAMES[series],
			newer: Array.length(Array.filter(own, row => isNewRelease(row.reading, row.number, opened))),
			series
		}) satisfies SeriesLatest
	})
}

export const latestToolHandlers = latestTools.toLayer(
	Effect.gen(function* () {
		const chapters = yield* Chapters
		// The first event of each stream is the whole catalogue and every saved position.
		const readProgress = pipe(
			Stream.runHead(chapters.progress),
			Effect.flatMap(Effect.fromOption),
			Effect.catchTag('NoSuchElementError', cause =>
				Effect.fail(ChaptersError.make({cause: Option.some(cause), message: 'The chapters could not be read.'}))
			)
		)
		const snapshot = Effect.catchTag(
			Effect.gen(function* () {
				const catalogue = yield* Effect.flatMap(Stream.runHead(chapters.events), Effect.fromOption)
				const progress = yield* readProgress
				const positions = HashMap.fromIterable(Array.map(progress.upserted, point => Tuple.make(point.key, point)))
				return {entries: catalogue.upserted, positions, progress, rows: chapterRows(catalogue.upserted, positions)}
			}),
			'NoSuchElementError',
			cause => Effect.fail(ChaptersError.make({cause: Option.some(cause), message: 'The chapters could not be read.'}))
		)
		return latestTools.of({
			latest_chapters: () => Effect.map(snapshot, read => ({series: latestOf(read.rows)})),
			// A mark is written once, against the version it read; a commit from another reader in between is reported, not overwritten.
			mark_chapter: Effect.fnUntraced(function* (input) {
				const read = yield* snapshot
				yield* Effect.filterOrFail(
					chapters.write(
						ReadingSave.make({
							base: ProgressVersion.make({
								epoch: read.progress.epoch,
								version: pipe(
									read.positions,
									HashMap.get(keyOf(input)),
									Option.match({onNone: Function.constant(0), onSome: found => found.version})
								)
							}),
							intent: ReadingIntent.cases.Mark.make({chapter: keyOf(input), read: input.read})
						})
					),
					written => !Predicate.isTagged(written, 'Stale'),
					() =>
						ReadingError.make({
							message: 'Another reader moved this chapter; read the chapters again before marking it.'
						})
				)
				// A mark changes no chapter, only the saved positions.
				const positions = HashMap.fromIterable(
					Array.map((yield* readProgress).upserted, point => Tuple.make(point.key, point))
				)
				const rows = chapterRows(read.entries, positions)
				const newer = pipe(
					rows,
					latestOf,
					Array.findFirst(value => value.series === input.series),
					Option.match({onNone: Function.constant(0), onSome: value => value.newer})
				)
				return yield* pipe(
					rows,
					Array.findFirst(row => row.series === input.series && row.number === input.number),
					Effect.fromOption,
					Effect.mapBoth({
						onFailure: () => ReadingError.make({message: 'The chapter is unavailable.'}),
						onSuccess: chapter => Struct.assign(chapter, {newer})
					})
				)
			}),
			// The page's rows in the web app's order, newest first, as its reducer keeps the catalogue.
			recent_chapters: Effect.fnUntraced(function* () {
				const read = yield* snapshot
				const now = yield* DateTime.now
				const entries = Array.sort(read.entries, Order.flip(byChapterNumber))
				return yield* renderMcp(h => latestView(h, {entries, now, positions: read.positions}))
			})
		})
	})
)
