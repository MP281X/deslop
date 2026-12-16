import {Array, Function, HashSet, Number, Option, Predicate, String, Struct, pipe} from 'effect'

import {countOf, percentOf} from '@deslop/components/format'
import {Control} from '@deslop/components/model'
import type {PaneRead} from '@deslop/components/panes'
import type {Tone} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import {ROW_OPEN, RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Row, meter} from '@deslop/components/web/row'
import {facts, headerActions, list, section} from '@deslop/components/web/split'
import type {ColumnOptions, NavPage} from '@deslop/components/web/split'
import {thumbnail} from '@deslop/components/web/tile'
import '@deslop/components/web/opm.css'

import type {OpmScreen} from '#app'

import {SERIES_GLYPHS, OpmRoute, listedSeries} from './screen.ts'
import type {ChapterRow} from './screen.ts'

import {SERIES_NAMES} from '#chapters/contract.ts'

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
		[chapter.data.title, chapter.name === chapter.data.title ? '' : chapter.name, chapter.status, stateOf(chapter)],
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
	if (Predicate.isUndefined(src) || String.isEmpty(src) || HashSet.has(screen.failedArt, src)) {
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
		.children(
			Icon(h, 'play', 14),
			h.span.class('opm-verb').children(verb),
			!String.isEmpty(label) && h.span.class('opm-number').children(label)
		)
}

// Show the saved page or release date below the chapter number.
function chapterCells(h: WebHost, chapter: ChapterRow, line: string) {
	const position = stateOf(chapter)
	return [
		Row.Labels(h).children(
			Row.Title(h, {text: chapter.data.title}),
			(String.isNonEmpty(line) || String.isNonEmpty(position)) &&
				Row.Line(h).children(
					String.isNonEmpty(line) && h.span.children(String.isNonEmpty(position) ? `${line} · ` : line),
					String.isNonEmpty(position) &&
						h.span.class(chapter.state === 'reading' ? 'opm-page' : undefined).children(position)
				),
			chapter.state === 'reading' && meter(h, chapter.ratio, {tone: BAR_TONES.reading})
		),
		chapter.fresh && Row.State(h, chapter.indicator, chapter.status).class('opm-new').attr('aria-hidden', 'true')
	]
}

// A chapter: its cover, its number over the page reached or its day, its bar while part read and a dot while new. A read chapter recedes.
function chapterRow(h: WebHost, screen: OpmScreen, chapter: ChapterRow, options: {readonly shown: boolean}) {
	return Row.Root(h, {key: chapter.data.id})
		.class('opm-chapter')
		.attr('data-state', chapter.state)
		.children(
			Row.Content(h, {
				current: options.shown,
				label: spokenRow(chapter),
				target: {
					href: screen.previewHref(chapter),
					open: link => screen.previewed(link, ROW_OPEN, chapter.identity, () => matchMedia('(width < 640px)').matches)
				}
			}).children(
				cover(h, screen, chapter, {height: 44, width: 32}),
				chapterCells(h, chapter, chapter.name === chapter.data.title ? '' : chapter.name)
			)
		)
}

function withNewCount(label: string, rows: readonly ChapterRow[]) {
	const fresh = Array.countBy(rows, Struct.get('fresh'))
	return fresh > 0 ? `${label} · ${fresh} new` : label
}

// Surface new chapters in the series menu without interrupting the reader.
export function seriesPages(screen: OpmScreen): readonly NavPage[] {
	return Array.map(listedSeries(screen.shelves), series => ({
		count: Option.some(screen.shelves[series].length),
		current: series === screen.series,
		href: OpmRoute.print(OpmRoute.Library({params: {}, search: {series: Option.some(series)}})),
		label: withNewCount(SERIES_NAMES[series], screen.shelves[series]),
		mark: pipe(
			Array.head(screen.shelves[series]),
			Option.flatMap(chapter => Option.fromUndefinedOr(chapter.cover)),
			Option.filter(source => !HashSet.has(screen.failedArt, source))
		),
		press: Option.none(),
		share: Option.none(),
		symbol: Option.some(SERIES_GLYPHS[series]),
		tint: Option.none()
	}))
}

// Every chapter of the series shown, newest first, under its name, which the pages menu beside it switches, with Resume on the chapter to pick up.
export function chapterList(h: WebHost, screen: OpmScreen, read: PaneRead) {
	const shown = Option.getOrUndefined(screen.preview.chapter)
	const resume = Option.getOrUndefined(screen.resume)
	const newest = screen.chapters.rows[0]
	const count = countOf(screen.chapters.rows.length, 'chapter', 'chapters')
	return {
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
			Predicate.isNotUndefined(resume) && readLink(h, screen, resume, resume.number),
			headerActions(h, {actions: screen.profile, choose: screen.choose})
		],
		lead: Predicate.isUndefined(newest) ? undefined : cover(h, screen, newest, {height: 28, width: 20}),
		read,
		subtitle: screen.chapters.empty ? undefined : withNewCount(count, screen.chapters.rows),
		title: SERIES_NAMES[screen.series]
	} satisfies ColumnOptions<never>
}

// How far the chapter was read: a ring with its share, the page reached and what is left, or, where it was not begun, its length alone with no empty ring.
function progressOf(h: WebHost, chapter: ChapterRow) {
	if (chapter.pages === 0) return undefined
	const left = chapter.pages - Number.round(chapter.ratio * chapter.pages, 0)
	return h.div.class('opm-progress').children(
		chapter.ratio > 0 &&
			h.span
				.class('opm-ring')
				.attr('aria-hidden', 'true')
				.children(
					meter(h, chapter.ratio, {ring: 56, thickness: 0.2, tone: BAR_TONES[chapter.state]}),
					h.b.children(percentOf(Number.round(chapter.ratio * 100, 0)))
				),
		h.div.children(
			h.strong.children(chapter.progress?.line ?? countOf(chapter.pages, 'page', 'pages')),
			h.small.children(chapter.state === 'reading' ? `${countOf(left, 'page', 'pages')} left` : chapter.status)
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
					: [Control.cases.Menu.make({id: 'chapter', items: [mark], label: 'More', symbol: Option.some('ellipsis')})],
				choose: screen.choose
			})
		],
		lead: cover(h, screen, chapter, {height: 28, width: 20}),
		read,
		status: Row.State(h, chapter.indicator, chapter.status),
		title: chapter.data.title
	} satisfies ColumnOptions<never>
}
