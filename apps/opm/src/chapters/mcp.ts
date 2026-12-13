import {Array, DateTime, Effect, Function, HashMap, Option, Order, Predicate, Schema, Stream, pipe} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {McpFragment, appOnly, appView, renderMcp} from '@deslop/runtime/server/mcp-app'

import {ChapterNumber, ChaptersError, ReadingError, SERIES_NAMES, Series, byChapterNumber, keyOf} from './contract.ts'
import type {ChapterEntry, ChapterKey, ProgressPoint, ProgressVersion} from './contract.ts'
import {LATEST, latestView} from './mcp-app.ts'
import {Chapters} from './server.ts'

type Reading = typeof Reading.Type
const Reading = Schema.Literals(['unread', 'reading', 'read'])

// A chapter as the model and the page see it: no page or cover links, only where reading stands.
export type ChapterRow = typeof ChapterRow.Type
const ChapterRow = Schema.Struct({
	number: ChapterNumber,
	page: Schema.Natural,
	pages: Schema.Natural,
	posted: Schema.OptionFromOptionalKey(Schema.String),
	reading: Reading,
	series: Series,
	title: Schema.String
})

type SeriesLatest = typeof SeriesLatest.Type
const SeriesLatest = Schema.Struct({
	latest: Schema.OptionFromOptionalKey(ChapterRow),
	name: Schema.String,
	newer: Schema.Int,
	series: Series
})

type MarkInput = typeof MarkInput.Type
const MarkInput = Schema.Struct({number: ChapterNumber, read: Schema.Boolean, series: Series})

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
		description: 'Each series’ newest chapters with their reading state, for the latest chapters page.',
		failure: ChaptersError,
		parameters: Tool.EmptyParams,
		success: McpFragment
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appOnly(LATEST)),
	Tool.make('mark_chapter', {
		description:
			'Mark one chapter read or unread, only when the user asks; unread starts it again from its first page.',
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
			const point = pipe(
				positions,
				HashMap.get(keyOf(entry)),
				Option.map(found => found.position)
			)
			const open: Reading = Option.exists(point, position => position.page > 0) ? 'reading' : 'unread'
			return {
				number: entry.number,
				page: Option.match(point, {onNone: Function.constant(0), onSome: position => position.page}),
				pages: entry.pageCount,
				posted: Option.map(entry.postedAt, DateTime.formatIso),
				reading: Option.exists(point, position => position.done) ? 'read' : open,
				series: entry.series,
				title: entry.title
			} satisfies ChapterRow
		})
	)
}

// Each series newest first; a chapter counts as new only while unread and newer than the newest one opened, as the shelf highlights it.
export function latestOf(rows: readonly ChapterRow[]) {
	const bySeries = Array.groupBy(rows, row => row.series)
	return Array.map(Series.literals, series => {
		const own = bySeries[series] ?? Array.empty<ChapterRow>()
		const opened = pipe(
			own,
			Array.findFirst(row => row.reading !== 'unread'),
			Option.map(row => row.number)
		)
		return {
			latest: Array.head(own),
			name: SERIES_NAMES[series],
			newer: Array.length(
				Array.filter(own, row => row.reading === 'unread' && !Option.exists(opened, number => row.number <= number))
			),
			series
		} satisfies SeriesLatest
	})
}

export const latestToolHandlers = latestTools.toLayer(
	Effect.gen(function* () {
		const chapters = yield* Chapters
		// The first event of each stream is the whole catalogue and every saved position.
		const snapshot = Effect.catchTag(
			Effect.gen(function* () {
				const catalogue = yield* Effect.flatMap(Stream.runHead(chapters.events), Effect.fromOption)
				const progress = yield* Effect.flatMap(Stream.runHead(chapters.progress), Effect.fromOption)
				const positions = HashMap.fromIterable(
					Array.map(progress.upserted, point => [keyOf(point.position), point] as const)
				)
				return {entries: catalogue.upserted, positions, progress, rows: chapterRows(catalogue.upserted, positions)}
			}),
			'NoSuchElementError',
			cause => Effect.fail(ChaptersError.make({cause: Option.some(cause), message: 'The chapters could not be read.'}))
		)
		const write = Effect.fnUntraced(function* (input: MarkInput, base: ProgressVersion) {
			return yield* chapters.write({
				base,
				mark: Option.some(true),
				position: {done: input.read, number: input.number, page: 0, series: input.series}
			})
		})
		return latestTools.of({
			latest_chapters: () => Effect.map(snapshot, read => ({series: latestOf(read.rows)})),
			// A mark writes like a reader's tap: against the version it read, once more against a newer one another reader saved.
			mark_chapter: Effect.fnUntraced(function* (input) {
				const read = yield* snapshot
				const first = yield* write(input, {
					epoch: read.progress.epoch,
					version: pipe(
						read.progress.upserted,
						Array.findFirst(found => keyOf(found.position) === keyOf(input)),
						Option.match({onNone: Function.constant(0), onSome: found => found.version})
					)
				})
				if (Predicate.isTagged(first, 'Stale') && Predicate.isTagged(yield* write(input, first.base), 'Stale')) {
					return yield* ReadingError.make({
						cause: Option.none(),
						message: 'Another reader moved this chapter; try again.'
					})
				}
				const rows = (yield* snapshot).rows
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
						onFailure: () => ReadingError.make({cause: Option.none(), message: 'The chapter is unavailable.'}),
						onSuccess: chapter => ({...chapter, newer})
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
