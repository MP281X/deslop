import {Array, HashMap, HashSet, Option, Predicate, String, pipe} from 'effect'

import {Figure, STATUS, noneFor} from '@deslop/components/format'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {ToolButton} from '@deslop/components/web/controls'
import {Empty} from '@deslop/components/web/feedback'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Mark, Picture, quantity} from '@deslop/components/web/status'
import {Cell, Meta, RowTarget, Table, TableGroup, TableRow, Text} from '@deslop/components/web/table'
import type {ColumnOptions} from '@deslop/components/web/table'

import type {OpmScreen} from '#app'

import {
	CONTINUE,
	NO_CHAPTERS,
	SEARCH_CHAPTERS,
	CHAPTERS,
	SERIES_GLYPHS,
	chapterPath,
	foundGroups,
	newCount,
	rowMeta
} from './screen.ts'
import type {ChapterRow, SectionId} from './screen.ts'

// Two columns: chapter identity + quiet facts on the left, reading progress or release state trailing right.
const CHAPTER = {label: 'Chapter', width: 'minmax(0, 1fr)'} satisfies ColumnOptions
const PROGRESS = {end: true, label: 'Progress', width: 'max-content'} satisfies ColumnOptions
// The MCP view's mark action, at the row's end.
const MARK = {end: true, label: 'Mark', width: 'max-content'} satisfies ColumnOptions

// How a chapter row is drawn: the cover it shows, empty for its series' glyph, and the section it opens over, with the page's handlers where it can be pressed. An MCP view passes none and its rows only read.
export type ChapterRowOptions = {
	readonly cover: string
	readonly parts?: OpmScreen['row']
	readonly pinned: boolean
	readonly section: SectionId
}

// A chapter's cover, or its series' glyph where it has none or it failed.
function cover(h: WebHost, chapter: ChapterRow, options: ChapterRowOptions) {
	if (String.isEmpty(options.cover)) {
		return Mark(h, {symbol: SERIES_GLYPHS[chapter.series]}).key(`none:${chapter.data.id}`)
	}
	const picture = Picture(h, options.cover, {size: {height: 28, width: 20}})
	return Predicate.isUndefined(options.parts)
		? picture
		: options.parts.coverFailed(picture, 'error', chapter.identity, options.cover)
}

// A chapter: its cover, its title opening it in the reader, and quiet metadata without repeating the current series.
function chapterCell(h: WebHost, chapter: ChapterRow, options: ChapterRowOptions) {
	const parts = options.parts
	const meta = rowMeta(chapter, options.section)
	const label = options.pinned ? `${CONTINUE}, ${chapter.spoken}` : chapter.spoken
	return Cell(h, CHAPTER, {name: true}).children(
		cover(h, chapter, options),
		Predicate.isUndefined(parts)
			? Text(h, {text: chapter.data.title})
			: RowTarget(
					h,
					{
						href: chapterPath({number: chapter.data.number, series: chapter.series}, options.section),
						open: link => parts.select(link, ROW_OPEN, chapter.data.id)
					},
					{label}
				).children(chapter.data.title),
		String.isNonEmpty(meta) && Meta(h, meta)
	)
}

// Unread progress or release state at the row's trailing edge: in-progress chapters draw a meter in OPM's tint and the page ratio.
function progressCell(h: WebHost, chapter: ChapterRow) {
	if (Predicate.isNotUndefined(chapter.progressRatio) && Predicate.isNotUndefined(chapter.progressShort)) {
		return Cell(h, PROGRESS).children(
			quantity(
				h,
				chapter.progressRatio,
				Figure.make({prefix: '', slot: 'none', unit: '', value: chapter.progressShort}),
				{label: chapter.word, tone: 'accent'}
			)
		)
	}
	// New in OPM's tint, as the iPhone says it, rather than a filled chip on every row.
	if (chapter.fresh) return Cell(h, PROGRESS).children(Text(h, {text: STATUS.new, tone: 'accent'}))
	if (chapter.muted) return Cell(h, PROGRESS).children(Meta(h, chapter.word))
	return Cell(h, PROGRESS).children(Text(h, {text: chapter.word}))
}

// A chapter's row, drawn again only when one of these changes, so a mark or a page turn never redraws the archive.
function chapterRow(h: WebHost, chapter: ChapterRow, parts: OpmScreen['row'], section: SectionId, art: string) {
	return TableRow(h, {key: chapter.data.id}).children(
		chapterCell(h, chapter, {cover: art, parts, pinned: false, section}),
		progressCell(h, chapter)
	)
}

function pinnedRow(h: WebHost, chapter: ChapterRow, parts: OpmScreen['row'], section: SectionId, art: string) {
	return TableRow(h, {key: `pinned:${chapter.data.id}`}).children(
		chapterCell(h, chapter, {cover: art, parts, pinned: true, section}),
		progressCell(h, chapter)
	)
}

type ListOptions = {
	readonly failedArt: OpmScreen['failedArt']
	readonly row: OpmScreen['row']
	readonly section: SectionId
}

// The cover a row shows, empty once it failed.
function artOf(screen: ListOptions, chapter: ChapterRow) {
	const art = chapter.cover ?? ''
	return HashSet.has(screen.failedArt, art) ? '' : art
}

function rowsOf(h: WebHost, screen: ListOptions, chapters: readonly ChapterRow[]) {
	return Array.map(chapters, chapter => h.lazy(chapterRow, chapter, screen.row, screen.section, artOf(screen, chapter)))
}

// The chapter to pick up under Continue, then what is new under its count, then the rest. The shelf comes first, as `h.lazy` tells its calls apart; the whole list stays as drawn while the reader over it turns pages.
function shelfTable(
	h: WebHost,
	shelf: OpmScreen['shelf'],
	row: ListOptions['row'],
	section: SectionId,
	failedArt: ListOptions['failedArt']
) {
	const screen = {failedArt, row, section}
	return Table(h, {
		columns: [CHAPTER, PROGRESS],
		groups: [
			Option.getOrUndefined(
				Option.map(shelf.pinned, pinned =>
					TableGroup(h, {
						key: 'continue',
						rows: h.lazy(pinnedRow, pinned, row, section, artOf(screen, pinned)),
						title: CONTINUE
					})
				)
			),
			Array.isReadonlyArrayNonEmpty(shelf.fresh) &&
				TableGroup(h, {count: shelf.fresh.length, key: 'new', rows: rowsOf(h, screen, shelf.fresh), title: STATUS.new}),
			Array.isReadonlyArrayNonEmpty(shelf.earlier) &&
				TableGroup(h, {key: 'earlier', rows: rowsOf(h, screen, shelf.earlier), title: 'Earlier'})
		],
		headless: true,
		key: section,
		label: CHAPTERS.label
	})
}

// The section's list; a search lists what it found across both series.
export function chapterList(h: WebHost, screen: OpmScreen) {
	const shelf = screen.shelf
	const symbol = CHAPTERS.symbol
	return Option.match(shelf.found, {
		onNone: () => {
			// An empty section is a quiet state, as on the iPhone, not a failure.
			if (screen.chapters.empty) return Empty(h, {symbol, title: NO_CHAPTERS})
			return h.lazy(shelfTable, shelf, screen.row, screen.section, screen.failedArt)
		},
		onSome: found =>
			Array.isReadonlyArrayEmpty(found)
				? Empty(h, {symbol: STATE_SYMBOLS.search, title: noneFor('chapters', screen.query)})
				: Table(h, {
						columns: [CHAPTER, PROGRESS],
						groups: Array.map(foundGroups(found), group =>
							TableGroup(h, {
								count: group.rows.length,
								key: group.key,
								rows: rowsOf(h, screen, group.rows),
								title: group.label
							})
						),
						headless: true,
						key: 'found',
						label: SEARCH_CHAPTERS
					})
	})
}

// latest_chapters as its MCP view: each series under its name and its count of new chapters, its newest chapter and where to pick up, each with progress and the mark that flips it read or unread through the host.
export function latestTable(
	h: WebHost,
	shelves: readonly {
		readonly chapters: readonly ChapterRow[]
		readonly label: string
		readonly newer: number
		readonly series: ChapterRow['series']
	}[],
	// Each chapter's mark_chapter input, by its id: the one that flips it read or unread.
	marks: HashMap.HashMap<string, string>
) {
	const listed = Array.filter(shelves, shelf => Array.isReadonlyArrayNonEmpty(shelf.chapters))
	if (Array.isReadonlyArrayEmpty(listed)) {
		return Empty(h, {symbol: CHAPTERS.symbol, title: NO_CHAPTERS})
	}
	return Table(h, {
		columns: [CHAPTER, PROGRESS, MARK],
		groups: Array.map(listed, shelf =>
			TableGroup(h, {
				key: shelf.series,
				rows: Array.map(shelf.chapters, chapter =>
					TableRow(h, {key: chapter.data.id}).children(
						chapterCell(h, chapter, {cover: chapter.cover ?? '', pinned: false, section: shelf.series}),
						progressCell(h, chapter),
						Cell(h, MARK).children(
							pipe(
								HashMap.get(marks, chapter.data.id),
								Option.map(input =>
									ToolButton(h, {
										arguments: input,
										label: chapter.state === 'read' ? 'Mark unread' : 'Mark read',
										tool: 'mark_chapter'
									})
								),
								Option.getOrUndefined
							)
						)
					)
				),
				title: shelf.label,
				trailing: shelf.newer > 0 ? newCount(shelf.newer) : undefined
			})
		),
		headless: true,
		key: 'latest',
		label: 'Latest chapters'
	}).attr('data-app', 'opm')
}
