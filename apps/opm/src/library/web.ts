import {Array, Function, HashSet, Number, Option, Predicate, String, pipe} from 'effect'

import {countOf} from '@deslop/components/format'
import {Control} from '@deslop/components/model'
import type {PaneRead} from '@deslop/components/panes'
import type {State, Tone} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import {ROW_OPEN, RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Row, meter} from '@deslop/components/web/row'
import {facts, headerActions, list, section, segments} from '@deslop/components/web/split'
import type {ColumnOptions, NavPage} from '@deslop/components/web/split'
import {thumbnail} from '@deslop/components/web/tile'
import '@deslop/components/web/opm.css'

import type {OpmScreen} from '#app'

import {OpmRoute, listedSeries, resumeOf} from './screen.ts'
import type {ChapterRow} from './screen.ts'

import {SERIES_NAMES} from '#chapters/contract.ts'
import {toolbarOf} from '#navigation/screen.ts'

// The series as a glyph where a cover is missing or failed: a book for the manga and a globe for the web.
const SERIES_GLYPHS = {manga: 'book.closed.fill', webcomic: 'globe'} as const

// A chapter's state as it is drawn: new and part read in blue, read in green, unread in grey.
const STATES = {
	new: {label: 'New', state: 'new'},
	read: {label: 'Read', state: 'healthy'},
	reading: {label: 'Reading', state: 'progress'},
	unread: {label: 'Unread', state: 'inactive'}
} as const satisfies Record<ChapterRow['state'], {readonly label: string; readonly state: State}>

// The bar's tone: blue while part read, green once read.
const BAR_TONES = {new: 'inactive', read: 'healthy', reading: 'progress', unread: 'inactive'} as const satisfies Record<
	ChapterRow['state'],
	Tone
>

// The symbol before each fact of the detail.
const FACT_SYMBOLS = {pages: 'photo', published: 'clock', series: 'book.closed.fill', title: 'doc.text'} as const

// What a row says after its state: the page reached while part read, else the day it came out.
function stateOf(chapter: ChapterRow) {
	return chapter.progress?.line ?? chapter.date
}

// The row's link says the chapter once, with its status, where the cover and bar only decorate.
function spokenRow(chapter: ChapterRow) {
	return pipe(
		[
			chapter.data.title,
			chapter.name === chapter.data.title ? '' : chapter.name,
			STATES[chapter.state].label,
			stateOf(chapter)
		],
		Array.filter(String.isNonEmpty),
		Array.join(', ')
	)
}

// A chapter's cover at the size given, or its series' glyph where it has none or it failed.
function cover(
	h: WebHost,
	screen: OpmScreen,
	chapter: ChapterRow,
	size: {readonly height: number; readonly width: number}
) {
	const src: ChapterRow['cover'] = chapter.cover
	if (Predicate.isUndefined(src) || HashSet.has(screen.failedArt, src)) {
		return h.span
			.key(`none:${chapter.data.id}`)
			.class('opm-cover')
			.attr('data-missing', '')
			.attr('aria-hidden', 'true')
			.children(Icon(h, SERIES_GLYPHS[chapter.series], 14))
	}
	return screen.coverFailed(thumbnail(h, src, size).class('opm-cover'), 'error', chapter.identity, src)
}

// The one way into the reader: Resume where a page was saved, else Read, in the header's one tone.
function readLink(h: WebHost, screen: OpmScreen, chapter: ChapterRow, label: string) {
	const verb = chapter.state === 'reading' ? 'Resume' : 'Read'
	return screen.selection
		.select(RowLink(h, Option.fromUndefinedOr(screen.href(chapter.identity))), ROW_OPEN, chapter.data.id)
		.class('split-button opm-read')
		.attrs({'aria-label': `${verb} ${chapter.data.title}`, 'data-prominent': ''})
		.children(Icon(h, 'play', 14), h.span.class('opm-verb').children(verb), !String.isEmpty(label) && label)
}

// What a chapter's row says after its cover, in the web list and the MCP view alike: its number over a quiet line, its state, how far it was read as a bar, then the page reached in blue or its day in grey.
export function chapterCells(h: WebHost, chapter: ChapterRow, line: string) {
	const state = STATES[chapter.state]
	return [
		Row.Labels(h).children(
			Row.Title(h, {text: chapter.data.title}),
			String.isNonEmpty(line) && Row.Line(h).children(line)
		),
		Row.State(h, state.state, state.label),
		meter(h, chapter.ratio, {tone: BAR_TONES[chapter.state]}),
		Row.Value(h, {
			text: chapter.progress?.text ?? chapter.date,
			tone: chapter.state === 'reading' ? 'progress' : undefined
		})
	]
}

// A chapter: its cover, its number and name, its state, how far it was read as a bar, then the page reached in blue or its day in grey. A read chapter recedes.
function chapterRow(h: WebHost, screen: OpmScreen, chapter: ChapterRow, options: {readonly shown: boolean}) {
	return Row.Root(h, {key: chapter.data.id})
		.class('opm-chapter')
		.attr('data-state', chapter.state)
		.children(
			Row.Content(h, {
				current: options.shown,
				label: spokenRow(chapter),
				target: {href: screen.previewHref(chapter), open: link => screen.previewed(link, ROW_OPEN, chapter.identity)}
			}).children(
				cover(h, screen, chapter, {height: 44, width: 32}),
				chapterCells(h, chapter, chapter.name === chapter.data.title ? '' : chapter.name)
			)
		)
}

// The series as the sidebar's pages under OPM, each with its number of chapters.
export function seriesPages(screen: OpmScreen): readonly NavPage[] {
	return Array.map(listedSeries(screen.shelves), series => ({
		count: Option.some(screen.shelves[series].length),
		current: series === screen.series,
		href: OpmRoute.print(OpmRoute.Library({params: {}, search: {series: Option.some(series)}})),
		label: SERIES_NAMES[series],
		mark: pipe(
			Array.head(screen.shelves[series]),
			Option.flatMap(chapter => Option.fromUndefinedOr(chapter.cover)),
			Option.filter(source => !HashSet.has(screen.failedArt, source))
		),
		press: Option.none(),
		share: Option.none()
	}))
}

// Every chapter of the series shown, newest first, under its cover, name and count, with Resume on the chapter to pick up; folded, the series are segments in the header.
export function chapterList(h: WebHost, screen: OpmScreen, read: PaneRead) {
	const shown = Option.getOrUndefined(screen.preview.chapter)
	const resume = Option.getOrUndefined(resumeOf(screen.chapters.rows))
	const newest = screen.chapters.rows[0]
	const listed = listedSeries(screen.shelves)
	return {
		compactTitle: 'OPM',
		content: () =>
			list(h, {
				key: `chapters:${screen.series}`,
				rows: section(
					h,
					'chapters',
					'',
					Array.map(screen.chapters.rows, chapter => chapterRow(h, screen, chapter, {shown: chapter === shown}))
				)
			}).class('opm-list'),
		controls: [
			listed.length > 1 &&
				segments(h, {
					choices: Array.map(listed, series => ({id: series, label: SERIES_NAMES[series]})),
					choose: screen.choose,
					label: 'Series',
					selected: screen.series
				}).class('opm-series'),
			Predicate.isNotUndefined(resume) && readLink(h, screen, resume, resume.number),
			headerActions(h, {actions: toolbarOf(screen), choose: screen.choose})
		],
		lead: Predicate.isUndefined(newest) ? undefined : cover(h, screen, newest, {height: 28, width: 20}),
		read,
		subtitle: screen.chapters.empty ? undefined : countOf(screen.chapters.rows.length, 'chapter', 'chapters'),
		title: SERIES_NAMES[screen.series]
	} satisfies ColumnOptions<never>
}

// How far the chapter was read: a ring with its share, the page reached and what is left, or its length where it was not begun.
function progressOf(h: WebHost, chapter: ChapterRow) {
	if (chapter.pages === 0) return undefined
	const state = STATES[chapter.state]
	const left = chapter.pages - Number.round(chapter.ratio * chapter.pages, 0)
	return h.div.class('opm-progress').children(
		h.span
			.class('opm-ring')
			.attr('aria-hidden', 'true')
			.children(
				meter(h, chapter.ratio, {ring: 56, thickness: 0.2, tone: BAR_TONES[chapter.state]}),
				h.b.children(`${Number.round(chapter.ratio * 100, 0)}%`)
			),
		h.div.children(
			h.strong.children(chapter.progress?.line ?? countOf(chapter.pages, 'page', 'pages')),
			h.small.children(chapter.state === 'reading' ? `${countOf(left, 'page', 'pages')} left` : state.label)
		)
	)
}

// What the chapter is: its series, its own name where it has one, the day it came out and its length.
function factsOf(chapter: ChapterRow) {
	return [
		{label: 'Series', symbol: FACT_SYMBOLS.series, value: SERIES_NAMES[chapter.series]},
		...(chapter.name === chapter.data.title ? [] : [{label: 'Title', symbol: FACT_SYMBOLS.title, value: chapter.name}]),
		...(String.isEmpty(chapter.date)
			? []
			: [{label: 'Published', symbol: FACT_SYMBOLS.published, value: chapter.date}]),
		...(chapter.pages === 0 ? [] : [{label: 'Pages', symbol: FACT_SYMBOLS.pages, value: `${chapter.pages}`}])
	]
}

// The chapter shown: its cover at reading size beside how far it was read and what it is; Resume and More, which marks it read or unread, in its header.
export function chapterDetail(h: WebHost, screen: OpmScreen, read: PaneRead) {
	const chapter = Option.getOrUndefined(screen.preview.chapter)
	if (Predicate.isUndefined(chapter)) {
		return {content: Function.constUndefined, read, title: ''} satisfies ColumnOptions<never>
	}
	const state = STATES[chapter.state]
	const mark: ChapterRow['mark'] = chapter.mark
	return {
		content: () =>
			h.div
				.key(chapter.data.id)
				.class('opm-detail')
				.children(
					h.div.class('opm-art').children(cover(h, screen, chapter, {height: 341, width: 240})),
					progressOf(h, chapter),
					facts(h, 'facts', factsOf(chapter))
				),
		controls: [
			readLink(h, screen, chapter, ''),
			headerActions(h, {
				actions: Predicate.isUndefined(mark)
					? []
					: [
							Control.cases.Menu.make({
								id: 'chapter',
								items: [{...mark, label: `Mark ${String.toLowerCase(mark.label)}`}],
								label: 'More',
								symbol: Option.some('ellipsis')
							})
						],
				choose: screen.choose
			})
		],
		lead: cover(h, screen, chapter, {height: 28, width: 20}),
		read,
		status: Row.State(h, state.state, state.label),
		title: chapter.data.title
	} satisfies ColumnOptions<never>
}
