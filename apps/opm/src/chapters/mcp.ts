import {Struct, Array, DateTime, Effect, Function, HashMap, Option, Predicate, Schema, Tuple, pipe} from 'effect'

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
	isNewRelease,
	keyOf,
	lastFinished,
	readingAt,
	Position
} from './contract.ts'
import type {ChapterEntry, ChapterKey, ProgressPoint, Reading} from './contract.ts'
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

export type Positions = HashMap.HashMap<ChapterKey, ProgressPoint>

// A chapter with where reading stands in it.
export function chapterRow(entry: ChapterEntry, positions: Positions) {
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
}

// What each series leads with, from the chapters newest first: its newest one, how many are new, as the shelf highlights them, and where to pick up.
export function latestOf(entries: readonly ChapterEntry[], positions: Positions) {
	const bySeries = Array.groupBy(entries, Struct.get('series'))
	const points = Array.groupBy(HashMap.values(positions), point => point.key.series)
	return Array.map(Series.literals, series => {
		const own = bySeries[series] ?? Array.empty<ChapterEntry>()
		const opened = HashMap.fromIterable(
			Array.map(points[series] ?? [], point => Tuple.make(point.key.number, Position.reading(point.reading)))
		)
		const readings = Array.map(own, entry =>
			pipe(opened, HashMap.get(entry.number), Option.getOrElse(Function.constant<Reading>('unread')))
		)
		const finished = lastFinished(own, (_, index) => readings[index] ?? 'unread')
		const newer = Array.filter(own, (entry, index) => isNewRelease(readings[index] ?? 'unread', entry.number, finished))
		const resume = pipe(
			own,
			Array.findFirst((_, index) => readings[index] === 'reading'),
			Option.orElse(() => Array.last(newer)),
			Option.filter(entry => entry !== own[0])
		)
		return SeriesLatest.make({
			latest: Option.map(Array.head(own), entry => chapterRow(entry, positions)),
			name: SERIES_NAMES[series],
			newer: newer.length,
			resume: Option.map(resume, entry => chapterRow(entry, positions)),
			series
		}) satisfies SeriesLatest
	})
}

export const latestToolHandlers = latestTools.toLayer(
	Effect.gen(function* () {
		const chapters = yield* Chapters
		const latest = Effect.map(chapters.current, read => latestOf(read.entries, read.positions))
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
				const key = keyOf(input)
				const read = yield* chapters.current
				yield* Effect.filterOrFail(
					chapters.write(
						ReadingSave.make({
							base: ProgressVersion.make({
								epoch: read.epoch,
								version: pipe(
									read.positions,
									HashMap.get(key),
									Option.match({onNone: Function.constant(0), onSome: found => found.version})
								)
							}),
							intent: ReadingIntent.cases.Mark.make({chapter: key, read: input.read})
						})
					),
					written => !Predicate.isTagged(written, 'Stale'),
					() =>
						ReadingError.make({
							message: 'Another reader moved this chapter; read the chapters again before marking it.'
						})
				)
				const marked = yield* chapters.current
				const shelf = Array.findFirst(
					latestOf(marked.entries, marked.positions),
					value => value.series === input.series
				)
				const chapter = pipe(
					marked.entries,
					Array.findFirst(entry => entry.series === input.series && entry.number === input.number),
					Option.map(entry => chapterRow(entry, marked.positions))
				)
				if (Option.isNone(shelf) || Option.isNone(chapter)) {
					return yield* ReadingError.make({message: 'The chapter is unavailable.'})
				}
				return {chapter: chapter.value, shelf: shelf.value}
			})
		})
	})
)
