import {Array, HashMap, HashSet, Option, Predicate, String, pipe} from 'effect'

import {STATUS, noneFor} from '@deslop/components/format'
import {STATE_SYMBOLS, sectionOf} from '@deslop/components/sections'
import {ToolButton} from '@deslop/components/web/controls'
import {Empty} from '@deslop/components/web/feedback'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Mark, Picture} from '@deslop/components/web/status'
import {Cell, Meta, RowTarget, Table, TableGroup, TableRow, Text} from '@deslop/components/web/table'
import type {ColumnOptions} from '@deslop/components/web/table'

import type {OpmScreen} from '#app'

import {
	CONTINUE,
	NO_CHAPTERS,
	SEARCH_CHAPTERS,
	SECTIONS,
	SERIES_GLYPHS,
	chapterPath,
	foundGroups,
	newCount
} from './screen.ts'
import type {ChapterRow, SectionId} from './screen.ts'

// One column: a chapter's cover, its title and its line, the state word leading it. Narrow, the line moves under the title, so no answer is cut.
const CHAPTER = {label: 'Chapter', width: 'minmax(0, 1fr)'} satisfies ColumnOptions
// The MCP view's mark action, at the row's end.
const MARK = {end: true, label: 'Mark', width: 'max-content'} satisfies ColumnOptions

// What a chapter row draws: its covers and the section it opens over, with the page's handlers where it can be pressed. An MCP view passes none and its rows only read.
export type ChapterRowOptions = {
	readonly coverFailed?: OpmScreen['coverFailed']
	readonly failedArt: OpmScreen['failedArt']
	readonly section: SectionId
	readonly selection?: OpmScreen['selection']
}

// A chapter's cover, or its series' glyph where it has none or it failed.
function cover(h: WebHost, screen: ChapterRowOptions, chapter: ChapterRow) {
	const src: ChapterRow['cover'] = chapter.cover
	if (Predicate.isUndefined(src) || String.isEmpty(src) || HashSet.has(screen.failedArt, src)) {
		return Mark(h, {symbol: SERIES_GLYPHS[chapter.series]}).key(`none:${chapter.data.id}`)
	}
	const picture = Picture(h, src, {size: {height: 28, width: 20}})
	return Predicate.isUndefined(screen.coverFailed)
		? picture
		: screen.coverFailed(picture, 'error', chapter.identity, src)
}

// A chapter: its cover, its title opening it in the reader, and its line, such as `New · Manga · 6 Dec`; `lead` puts the pinned row's word first.
function chapterCell(h: WebHost, screen: ChapterRowOptions, chapter: ChapterRow, lead: Option.Option<string>) {
	const selection = screen.selection
	const line = Option.match(lead, {onNone: () => chapter.line, onSome: word => `${word} · ${chapter.line}`})
	return Cell(h, CHAPTER, {name: true}).children(
		cover(h, screen, chapter),
		Predicate.isUndefined(selection)
			? Text(h, {text: chapter.data.title})
			: RowTarget(
					h,
					{
						href: chapterPath({number: chapter.data.number, series: chapter.series}, screen.section),
						open: link => selection.select(link, ROW_OPEN, chapter.data.id)
					},
					{label: Option.match(lead, {onNone: () => chapter.spoken, onSome: word => `${word}, ${chapter.spoken}`})}
				).children(chapter.data.title),
		Meta(h, line)
	)
}

function chapterRow(h: WebHost, screen: ChapterRowOptions, chapter: ChapterRow, lead = Option.none<string>()) {
	return TableRow(h, {key: Option.isSome(lead) ? `pinned:${chapter.data.id}` : chapter.data.id}).children(
		chapterCell(h, screen, chapter, lead)
	)
}

// The section's list: the chapter to pick up pinned on top, then what is new under its count, then the rest; a search lists what it found across both series.
export function chapterList(h: WebHost, screen: OpmScreen) {
	const shelf = screen.shelf
	const symbol = sectionOf(SECTIONS, screen.section).symbol
	return Option.match(shelf.found, {
		onNone: () => {
			// An empty section is a quiet state, as on the iPhone, not a failure.
			if (screen.chapters.empty) return Empty(h, {symbol, title: NO_CHAPTERS})
			return Table(h, {
				columns: [CHAPTER],
				groups: [
					Array.isReadonlyArrayNonEmpty(shelf.fresh) &&
						TableGroup(h, {
							count: shelf.fresh.length,
							key: 'new',
							rows: Array.map(shelf.fresh, chapter => chapterRow(h, screen, chapter)),
							title: STATUS.new
						}),
					Array.isReadonlyArrayNonEmpty(shelf.earlier) &&
						TableGroup(h, {
							key: 'earlier',
							rows: Array.map(shelf.earlier, chapter => chapterRow(h, screen, chapter)),
							title: 'Earlier'
						})
				],
				headless: true,
				key: screen.section,
				label: sectionOf(SECTIONS, screen.section).label,
				rows: Option.getOrUndefined(
					Option.map(shelf.pinned, pinned => chapterRow(h, screen, pinned, Option.some(CONTINUE)))
				)
			})
		},
		onSome: found =>
			Array.isReadonlyArrayEmpty(found)
				? Empty(h, {symbol: STATE_SYMBOLS.search, title: noneFor('chapters', screen.query)})
				: Table(h, {
						columns: [CHAPTER],
						groups: Array.map(foundGroups(found), group =>
							TableGroup(h, {
								count: group.rows.length,
								key: group.key,
								rows: Array.map(group.rows, chapter => chapterRow(h, screen, chapter)),
								title: group.label
							})
						),
						headless: true,
						key: 'found',
						label: SEARCH_CHAPTERS
					})
	})
}

// latest_chapters as its MCP view: each series under its name and its count of new chapters, its newest chapter and where to pick up, each with the mark that flips it read or unread through the host.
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
		return Empty(h, {symbol: sectionOf(SECTIONS, 'chapters').symbol, title: NO_CHAPTERS})
	}
	const screen = {failedArt: HashSet.empty<string>(), section: 'chapters'} as const
	return Table(h, {
		columns: [CHAPTER, MARK],
		groups: Array.map(listed, shelf =>
			TableGroup(h, {
				key: shelf.series,
				rows: Array.map(shelf.chapters, chapter =>
					TableRow(h, {key: chapter.data.id}).children(
						chapterCell(h, screen, chapter, Option.none()),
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
	})
}
