import {Array, HashSet, Option, Predicate, String, Struct, pipe} from 'effect'

import {Segmented, SegmentLink} from '@deslop/components/web/controls'
import {Empty} from '@deslop/components/web/feedback'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Chip, Mark, Picture} from '@deslop/components/web/status'
import {Cell, Meta, RowTarget, Table, TableGroup, TableRow, Text} from '@deslop/components/web/table'
import type {ColumnOptions} from '@deslop/components/web/table'

import type {OpmScreen} from '#app'

import {NO_CHAPTERS, SERIES_GLYPHS, OpmRoute, listedSeries} from './screen.ts'
import type {ChapterRow} from './screen.ts'

import {SERIES_NAMES} from '#chapters/contract.ts'

const CHAPTER = {label: 'Chapter', width: 'minmax(0, 1fr)'} satisfies ColumnOptions
const STATUS = {label: 'Status', width: 'max-content'} satisfies ColumnOptions
const POSTED = {end: true, label: 'Posted', optional: true, width: '112px'} satisfies ColumnOptions

// The chapter list's screen model: its series and rows and the covers that failed, with the page's handlers where it can be pressed. An MCP view passes the model alone and draws the same rows, read-only.
export type ChapterTableOptions = {
	readonly chapters: OpmScreen['chapters']
	readonly coverFailed?: OpmScreen['coverFailed']
	readonly failedArt: OpmScreen['failedArt']
	readonly selection?: OpmScreen['selection']
	readonly series: OpmScreen['series']
}

// A chapter's cover, or its series' glyph where it has none or it failed.
function cover(h: WebHost, screen: ChapterTableOptions, chapter: ChapterRow) {
	const src: ChapterRow['cover'] = chapter.cover
	if (Predicate.isUndefined(src) || String.isEmpty(src) || HashSet.has(screen.failedArt, src)) {
		return Mark(h, {symbol: SERIES_GLYPHS[chapter.series]}).key(`none:${chapter.data.id}`)
	}
	const picture = Picture(h, src, {size: {height: 28, width: 20}})
	return Predicate.isUndefined(screen.coverFailed)
		? picture
		: screen.coverFailed(picture, 'error', chapter.identity, src)
}

// A release is highlighted only while new; a part-read chapter says its page, as "Page 4 of 12", and a read one says so quietly.
function status(h: WebHost, chapter: ChapterRow) {
	if (chapter.state === 'new') return Chip(h, {label: chapter.status, tone: 'new'})
	if (chapter.state === 'read') return Meta(h, chapter.status)
	return pipe(
		Option.fromUndefinedOr(chapter.progress),
		Option.map(progress => Meta(h, progress.line)),
		Option.getOrUndefined
	)
}

function chapterRow(h: WebHost, screen: ChapterTableOptions, chapter: ChapterRow) {
	const selection = screen.selection
	return TableRow(h, {key: chapter.data.id}).children(
		Cell(h, CHAPTER, {name: true}).children(
			cover(h, screen, chapter),
			Predicate.isUndefined(selection)
				? Text(h, {text: chapter.data.title})
				: RowTarget(
						h,
						{
							href: OpmRoute.print(
								OpmRoute.Library({
									params: {},
									search: {chapter: Option.some(chapter.data.number), series: Option.some(chapter.series)}
								})
							),
							open: link => selection.select(link, ROW_OPEN, chapter.data.id)
						},
						{label: chapter.spoken}
					).children(chapter.data.title),
			chapter.name !== chapter.data.title && Meta(h, chapter.name)
		),
		Cell(h, STATUS).children(status(h, chapter)),
		Cell(h, POSTED).children(chapter.date)
	)
}

// The series as one segmented choice, each with its count of new chapters.
export function seriesFilter(h: WebHost, screen: OpmScreen) {
	return Segmented(h, 'Series').children(
		Array.map(listedSeries(screen.shelves), series => {
			const fresh = Array.countBy(screen.shelves[series], Struct.get('fresh'))
			return screen
				.choose(
					SegmentLink(h, {
						count: fresh > 0 ? fresh : undefined,
						current: series === screen.series,
						href: OpmRoute.print(OpmRoute.Library({params: {}, search: {series: Option.some(series)}})),
						label: SERIES_NAMES[series]
					}).key(series),
					ROW_OPEN,
					() => Option.some(series)
				)
				.attr('title', fresh > 0 ? `${fresh} new` : SERIES_NAMES[series])
		})
	)
}

export function chapterTable(h: WebHost, screen: ChapterTableOptions) {
	// An empty series is a quiet state, as on the iPhone, not a failure.
	if (Array.isReadonlyArrayEmpty(screen.chapters.rows)) {
		return Empty(h, {symbol: 'book.closed.fill', title: NO_CHAPTERS})
	}
	return Table(h, {
		columns: [CHAPTER, STATUS, POSTED],
		key: screen.series,
		label: SERIES_NAMES[screen.series],
		rows: Array.map(screen.chapters.rows, chapter => chapterRow(h, screen, chapter))
	})
}

// Several series' chapters in one table, each under its series' name, so their columns line up; a series with none is left out, and with none at all the list's own line.
export function shelvesTable(h: WebHost, shelves: readonly ChapterTableOptions[]) {
	const listed = Array.filter(shelves, shelf => Array.isReadonlyArrayNonEmpty(shelf.chapters.rows))
	if (Array.isReadonlyArrayEmpty(listed)) return Empty(h, {symbol: 'book.closed.fill', title: NO_CHAPTERS})
	return Table(h, {
		columns: [CHAPTER, STATUS, POSTED],
		groups: Array.map(listed, shelf =>
			TableGroup(h, {
				key: shelf.series,
				rows: Array.map(shelf.chapters.rows, chapter => chapterRow(h, shelf, chapter)),
				title: SERIES_NAMES[shelf.series]
			})
		),
		key: 'shelves',
		label: 'Chapters'
	})
}
