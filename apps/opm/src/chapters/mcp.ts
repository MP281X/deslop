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

import {appView, renderMcp, resultView} from '@deslop/runtime/server/mcp-app'

import {
	ChapterRow,
	SeriesLatest,
	ChapterNumber,
	ProgressVersion,
	ReadingSave,
	ChaptersError,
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
import {LATEST} from './mcp-app.ts'
import {Chapters} from './server.ts'

import {latestShelves} from '#library/screen.ts'
import {latestTable} from '#library/web.ts'

export class MarkInput extends Schema.Class<MarkInput, {readonly brand: unique symbol}>('opm/MarkInput')({
	number: ChapterNumber,
	read: Schema.Boolean,
	series: Series
}) {}

const latestChapters = Tool.make('latest_chapters', {
	description: 'Newest manga and webcomic chapters, new counts and where to resume. Page indexes start at zero.',
	failure: ChaptersError,
	parameters: Tool.EmptyParams,
	success: Schema.Struct({series: Schema.Array(SeriesLatest)})
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)
	.annotate(Tool.Meta, appView(LATEST))

export const latestTools = Toolkit.make(
	latestChapters,
	resultView(latestChapters, LATEST),
	Tool.make('mark_chapter', {
		description:
			'Mark one chapter read or unread, only when the user asks; unread forgets where reading stood, so it opens from its first page.',
		failure: Schema.Union([ChaptersError, ReadingError]),
		parameters: MarkInput,
		success: Schema.Struct({chapter: ChapterRow, shelf: SeriesLatest})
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
		const newer = Array.filter(own, row => isNewRelease(row.reading, row.number, opened))
		const resume = pipe(
			own,
			Array.findFirst(row => row.reading === 'reading'),
			Option.orElse(() => Array.last(newer)),
			Option.filter(row => row !== own[0])
		)
		return SeriesLatest.make({
			latest: Array.head(own),
			name: SERIES_NAMES[series],
			newer: newer.length,
			resume,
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
				return {entries: catalogue.upserted, positions, progress}
			}),
			'NoSuchElementError',
			cause => Effect.fail(ChaptersError.make({cause: Option.some(cause), message: 'The chapters could not be read.'}))
		)
		const latest = Effect.map(snapshot, read => latestOf(chapterRows(read.entries, read.positions)))
		return latestTools.of({
			latest_chapters: () => Effect.map(latest, series => ({series})),
			latest_chapters_view: Effect.fnUntraced(function* (input) {
				const shelves = latestShelves(input.result.series, yield* DateTime.now)
				// Each row's mark_chapter input, by its id: it flips the chapter, a read one to unread and any other to read.
				const marks = yield* pipe(
					shelves,
					Array.flatMap(Struct.get('chapters')),
					Effect.forEach(
						chapter =>
							pipe(
								MarkInput.make({number: chapter.data.number, read: chapter.state !== 'read', series: chapter.series}),
								Schema.encodeEffect(Schema.fromJsonString(MarkInput)),
								Effect.mapBoth({
									onFailure: cause =>
										ChaptersError.make({cause: Option.some(cause), message: 'The chapters could not be drawn.'}),
									onSuccess: json => Tuple.make(chapter.data.id, json)
								})
							),
						{concurrency: 1}
					)
				)
				return yield* renderMcp(h => latestTable(h, shelves, HashMap.fromIterable(marks)))
			}),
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
				const shelf = Array.findFirst(latestOf(rows), value => value.series === input.series)
				const chapter = Array.findFirst(rows, row => row.series === input.series && row.number === input.number)
				if (Option.isNone(shelf) || Option.isNone(chapter)) {
					return yield* ReadingError.make({message: 'The chapter is unavailable.'})
				}
				return {chapter: chapter.value, shelf: shelf.value}
			})
		})
	})
)
