import {Array, HashSet, Number, Option, Predicate, Schema, String, pipe} from 'effect'

import type {View} from 'effect/ui'

import type {PaneRead} from '@deslop/components/panes'
import {Icon} from '@deslop/components/web'
import {ROW_OPEN, RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {list, section} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'
import {SAVED_VIEW} from '@deslop/runtime/client/snapshot'
import '@deslop/components/web/opm.css'

import type {OpmScreen} from '#app'

import {OpmRoute, shelfOrder} from './screen.ts'
import type {ChapterRow} from './screen.ts'

import {SERIES_NAMES} from '#chapters/contract.ts'

// The series as glyphs where a cover is missing or failed: a book for the manga and a globe for the web.
const SERIES_GLYPHS = {manga: 'book.closed.fill', webcomic: 'globe'} as const

// A chapter's Read or Unread button before it is bound, named with its series and chapter.
export function markButton(h: WebHost, chapter: ChapterRow, mark: NonNullable<ChapterRow['mark']>) {
	return Row.Action(h).attrs({
		'aria-disabled': mark.disabled ? 'true' : 'false',
		'aria-label': `Mark ${SERIES_NAMES[chapter.series]} ${chapter.data.title} ${mark.label}`
	})
}

// A chapter's row as the MCP view lists it: its number and name, its day, and how far reading went or that it is new.
export function chapterLine(h: WebHost, chapter: ChapterRow, action: View.Input<never>) {
	const quiet = chapter.muted ? 'secondary' : undefined
	const value = chapter.progress?.text ?? (chapter.fresh ? 'New' : '')
	return Row.Root(h, {key: chapter.data.id}).children(
		Row.Content(h).children(
			Row.Labels(h).children(
				Row.Title(h, {text: chapter.display, tone: chapter.fresh ? 'opm' : quiet}),
				!String.isEmpty(chapter.date) && Row.Line(h).children(chapter.date)
			),
			!String.isEmpty(value) && Row.Value(h, {text: value})
		),
		action
	)
}

// The chapter's status as one glyph: a gold dot when new, an empty ring before it is opened, a gold ring filling with the pages read, and a check once read.
function stateGlyph(h: WebHost, chapter: ChapterRow) {
	return h.span
		.class('opm-state')
		.attrs({'aria-hidden': 'true', 'data-state': chapter.state})
		.style({'--opm-ratio': `${Number.round(chapter.ratio * 100, 0)}%`})
		.children(chapter.state === 'read' && Icon(h, 'checkmark', 16))
}

// The row's link says the chapter once, with its status, where the glyphs only decorate.
function spokenRow(chapter: ChapterRow) {
	const reached = chapter.progress?.line
	return pipe(
		[
			`Chapter ${chapter.number}`,
			chapter.name === chapter.data.title ? '' : chapter.name,
			reached ?? chapter.date,
			chapter.state === 'new' ? 'New' : ''
		],
		Array.filter(String.isNonEmpty),
		Array.join(', ')
	)
}

export type Artwork = typeof Artwork.Type
export const Artwork = Schema.Literals(['shelf', 'thumbnail', 'none'])

// A chapter: on a shelf a cover card, in a series' list a row; either way its number and name, its day or the page reached in gold, and its status, which marks it read or unread when pressed. A read chapter recedes.
function chapterRow(h: WebHost, screen: OpmScreen, chapter: ChapterRow, artwork: Artwork) {
	const mark = chapter.mark
	const cover: ChapterRow['cover'] = chapter.cover
	const named = chapter.name !== chapter.data.title
	const shelf = artwork === 'shelf'
	const glyphSize = shelf ? 22 : 14
	const art =
		Predicate.isNotUndefined(cover) && !HashSet.has(screen.failedArt, cover)
			? screen.coverFailed(
					h.img
						.key(cover)
						.class('split-cover opm-cover')
						.attrs({alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', src: cover}),
					'error',
					chapter.identity,
					cover
				)
			: h.span
					.class('split-cover opm-cover opm-fallback')
					.attr('aria-hidden', 'true')
					.children(
						Icon(h, SERIES_GLYPHS[chapter.series], glyphSize),
						shelf && h.small.children(SERIES_NAMES[chapter.series]),
						shelf && h.strong.children(chapter.number)
					)
	const value = chapter.progress?.text ?? chapter.date
	return Row.Root(h, {key: chapter.data.id})
		.class('opm-chapter')
		.children(
			Row.Content(h, {
				label: spokenRow(chapter),
				target: Option.getOrUndefined(
					Option.map(Option.fromUndefinedOr(screen.href(chapter.identity)), href => ({
						href,
						open: (link: ReturnType<typeof RowLink<never>>) => screen.selection.select(link, ROW_OPEN, chapter.data.id)
					}))
				)
			})
				.class('opm-chapter-link')
				.children(
					artwork !== 'none' && art,
					(named || !shelf) &&
						h.span
							.class('opm-number')
							.attr('aria-hidden', 'true')
							.children(named && chapter.number),
					Row.Title(h, {text: chapter.name}).class('opm-chapter-title'),
					!String.isEmpty(value) && Row.Value(h, {text: value}).class('opm-chapter-value')
				),
			Predicate.isUndefined(mark)
				? h.span
						.class('opm-mark')
						.attr('role', 'img')
						.attr('aria-label', chapter.status)
						.children(stateGlyph(h, chapter))
				: screen
						.choose(markButton(h, chapter, mark).class('opm-mark'), 'click', () =>
							mark.disabled ? Option.none() : Option.some(mark.id)
						)
						.attr('title', `Mark ${String.toLowerCase(mark.label)}`)
						.children(stateGlyph(h, chapter))
		)
}

// Each series under its name, its newest three chapters as covers, and a chevron to every chapter of it.
export function home(h: WebHost, screen: OpmScreen) {
	const chosen = Option.isSome(screen.directory.selection)
	return list(h, {
		key: 'home',
		rows: Array.map(shelfOrder(screen.shelves), series => {
			const chapters = screen.shelves[series]
			const active = chosen && screen.series === series
			return h.div
				.key(series)
				.class('split-section opm-shelf')
				.attrs({'data-active': active ? '' : undefined, 'data-series': series})
				.children(
					h.h2.children(
						screen
							.choose(
								RowLink(
									h,
									Option.some(OpmRoute.print(OpmRoute.Library({params: {}, search: {series: Option.some(series)}})))
								),
								ROW_OPEN,
								() => Option.some(series)
							)
							.class('opm-shelf-link')
							.attrs({
								'aria-current': active ? 'true' : undefined,
								'aria-label': `All ${chapters.length} ${SERIES_NAMES[series]} chapters`
							})
							.children(h.span.children(SERIES_NAMES[series]), Icon(h, 'chevron.right', 16))
					),
					h.div
						.class('opm-covers')
						.attr('role', 'list')
						.children(
							pipe(
								chapters,
								Array.take(3),
								Array.map(chapter => chapterRow(h, screen, chapter, 'shelf'))
							)
						)
				)
		})
	}).class('opm-catalogue')
}

export function detail(h: WebHost, screen: OpmScreen, read: PaneRead) {
	// A series with no cover at all lists its chapters without an empty column where covers would stand.
	const cover = Array.some(screen.chapters.rows, chapter => Predicate.isNotUndefined(chapter.cover))
	return {
		content: () =>
			list(h, {
				key: `chapters:${screen.series}`,
				rows: section(
					h,
					'chapters',
					'',
					Array.map(screen.chapters.rows, chapter => chapterRow(h, screen, chapter, cover ? 'thumbnail' : 'none'))
				)
			}).class('opm-catalogue'),
		read,
		subtitle: screen.offline ? SAVED_VIEW : undefined,
		title: screen.chapters.empty ? '' : SERIES_NAMES[screen.series]
	} satisfies ColumnOptions<never>
}
