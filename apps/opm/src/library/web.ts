import {Array, Function, HashSet, Option, Predicate, String, pipe} from 'effect'

import {Control} from '@deslop/components/model'
import type {PaneRead} from '@deslop/components/panes'
import {Icon} from '@deslop/components/web'
import {ROW_OPEN, RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {headerActions, list, section, segments} from '@deslop/components/web/split'
import type {ColumnOptions, NavPage} from '@deslop/components/web/split'
import '@deslop/components/web/opm.css'

import type {OpmScreen} from '#app'

import {OpmRoute, listedSeries} from './screen.ts'
import type {ChapterRow} from './screen.ts'

import {SERIES_NAMES} from '#chapters/contract.ts'
import {toolbarOf} from '#navigation/screen.ts'

// The series as a glyph where a cover is missing or failed: a book for the manga and a globe for the web.
const SERIES_GLYPHS = {manga: 'book.closed.fill', webcomic: 'globe'} as const

// What a row says after its number: the page reached while part read, else the day it came out.
function stateOf(chapter: ChapterRow) {
	return chapter.progress?.line ?? chapter.date
}

// The row's link says the chapter once, with its status, where the dot only decorates.
function spokenRow(chapter: ChapterRow) {
	return pipe(
		[
			chapter.data.title,
			chapter.name === chapter.data.title ? '' : chapter.name,
			stateOf(chapter),
			chapter.fresh ? 'New' : ''
		],
		Array.filter(String.isNonEmpty),
		Array.join(', ')
	)
}

// The one way into the reader: Resume where a page was saved, else Read.
function readLink(h: WebHost, screen: OpmScreen, chapter: ChapterRow) {
	const href = screen.href(chapter.identity)
	const label = chapter.state === 'reading' ? 'Resume' : 'Read'
	return screen.selection
		.select(RowLink(h, Option.fromUndefinedOr(href)), ROW_OPEN, chapter.data.id)
		.class('split-button opm-read')
		.attrs({'aria-label': `${label} ${chapter.data.title}`, 'data-prominent': ''})
		.children(Icon(h, 'play', 14), label)
}

// A chapter: its number and name, then the page reached in ink or its day in grey, and a gold dot when it is new. The chapter to pick up carries its own Resume where the detail is out of sight.
function chapterRow(
	h: WebHost,
	screen: OpmScreen,
	chapter: ChapterRow,
	place: {readonly resume: boolean; readonly shown: boolean}
) {
	return Row.Root(h, {key: chapter.data.id})
		.class('opm-chapter')
		.children(
			Row.Content(h, {
				current: place.shown,
				label: spokenRow(chapter),
				target: {href: screen.previewHref(chapter), open: link => screen.previewed(link, ROW_OPEN, chapter.identity)}
			}).children(
				h.span
					.class('design-row-title opm-name')
					.children(
						h.span.children(chapter.data.title),
						chapter.name !== chapter.data.title && h.span.class('opm-quiet').children(chapter.name)
					),
				chapter.fresh && h.span.class('opm-new').attr('aria-hidden', 'true'),
				Row.Value(h, {text: stateOf(chapter), tone: chapter.state === 'reading' ? undefined : 'secondary'}).class(
					chapter.state === 'reading' && 'opm-reached'
				)
			),
			place.resume && readLink(h, screen, chapter)
		)
}

// The series as the sidebar's pages under OPM, each with as many chapters as its list shows.
export function seriesPages(screen: OpmScreen): readonly NavPage[] {
	return Array.map(listedSeries(screen.shelves), series => ({
		count: Option.some(screen.shelves[series].length),
		current: series === screen.series,
		href: OpmRoute.print(OpmRoute.Library({params: {}, search: {series: Option.some(series)}})),
		label: SERIES_NAMES[series],
		press: Option.none()
	}))
}

// Every chapter of the series shown, newest first, under its name and count; folded, the series are segments in the header.
export function chapterList(h: WebHost, screen: OpmScreen, read: PaneRead) {
	const shown = Option.getOrUndefined(screen.preview.chapter)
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
					Array.map(screen.chapters.rows, chapter =>
						chapterRow(h, screen, chapter, {
							resume: !screen.preview.chosen && chapter === shown,
							shown: chapter === shown
						})
					)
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
			headerActions(h, {actions: toolbarOf(screen), choose: screen.choose})
		],
		read,
		subtitle: screen.chapters.empty ? undefined : `${screen.chapters.rows.length} chapters`,
		title: SERIES_NAMES[screen.series]
	} satisfies ColumnOptions<never>
}

// The chapter's cover at reading size, or the series' glyph in its place.
function cover(h: WebHost, screen: OpmScreen, chapter: ChapterRow) {
	const src: ChapterRow['cover'] = chapter.cover
	if (Predicate.isUndefined(src) || HashSet.has(screen.failedArt, src)) {
		return h.span
			.key(`none:${chapter.data.id}`)
			.class('opm-cover')
			.attr('data-missing', '')
			.attr('aria-hidden', 'true')
			.children(Icon(h, SERIES_GLYPHS[chapter.series], 24))
	}
	return screen.coverFailed(
		h.img.key(src).class('opm-cover').attrs({alt: '', referrerpolicy: 'no-referrer', src}),
		'error',
		chapter.identity,
		src
	)
}

// The chapter shown: its cover, the way into it and how far it was read; its More marks it read or unread.
export function chapterDetail(h: WebHost, screen: OpmScreen, read: PaneRead) {
	const chapter = Option.getOrUndefined(screen.preview.chapter)
	if (Predicate.isUndefined(chapter)) {
		return {content: Function.constUndefined, read, title: ''} satisfies ColumnOptions<never>
	}
	const mark: ChapterRow['mark'] = chapter.mark
	const facts = pipe(
		[chapter.name === chapter.data.title ? '' : chapter.name, SERIES_NAMES[chapter.series]],
		Array.filter(String.isNonEmpty),
		Array.join(' · ')
	)
	return {
		content: () =>
			h.div
				.key(chapter.data.id)
				.class('opm-detail')
				.children(
					cover(h, screen, chapter),
					h.div.class('opm-actions').children(readLink(h, screen, chapter), h.span.children(stateOf(chapter)))
				),
		controls: headerActions(h, {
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
		}),
		read,
		subtitle: facts,
		title: chapter.data.title
	} satisfies ColumnOptions<never>
}
