import {Array, HashSet, Option, Predicate, String, pipe} from 'effect'

import {Icon} from '@deslop/components/web'
import {ROW_OPEN, RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Row, meter} from '@deslop/components/web/row'
import {list, section} from '@deslop/components/web/split'
import {thumbnail} from '@deslop/components/web/tile'
import '@deslop/components/web/opm.css'

import type {OpmScreen} from '#app'

import {SERIES_GLYPHS, OpmRoute, listedSeries} from './screen.ts'
import type {ChapterRow} from './screen.ts'

import {SERIES_NAMES} from '#chapters/contract.ts'

// The row's link says the chapter once, with its status, where the cover and ring only decorate.
function spokenRow(chapter: ChapterRow) {
	return pipe(
		[
			chapter.data.title,
			chapter.name === chapter.data.title ? '' : chapter.name,
			chapter.status,
			chapter.progress?.line ?? chapter.date
		],
		Array.filter(String.isNonEmpty),
		Array.join(', ')
	)
}

// A chapter's cover at the size given, or its series' glyph where it has none or it failed.
function cover(h: WebHost, screen: OpmScreen, chapter: ChapterRow) {
	const src: ChapterRow['cover'] = chapter.cover
	if (Predicate.isUndefined(src) || String.isEmpty(src) || HashSet.has(screen.failedArt, src)) {
		return h.span
			.key(`none:${chapter.data.id}`)
			.class('opm-cover')
			.attr('data-missing', '')
			.attr('aria-hidden', 'true')
			.children(Icon(h, SERIES_GLYPHS[chapter.series], 14))
	}
	return screen.coverFailed(
		thumbnail(h, src, {height: 48, width: 34}).class('opm-cover'),
		'error',
		chapter.identity,
		src
	)
}

function chapterRow(h: WebHost, screen: OpmScreen, chapter: ChapterRow) {
	return Row.Root(h, {key: chapter.data.id})
		.class('opm-chapter')
		.attr('data-state', chapter.state)
		.children(
			Row.Content(h, {
				label: spokenRow(chapter),
				target: {
					href: OpmRoute.print(
						OpmRoute.Library({
							params: {},
							search: {chapter: Option.some(chapter.data.number), series: Option.some(chapter.series)}
						})
					),
					open: link => screen.selection.select(link, ROW_OPEN, chapter.data.id)
				}
			}).children(
				cover(h, screen, chapter),
				Row.Labels(h).children(
					Row.Title(h, {text: chapter.data.title}),
					String.isNonEmpty(chapter.date) && Row.Line(h).children(chapter.date)
				),
				chapter.state === 'reading' && meter(h, chapter.ratio, {ring: 16, thickness: 0.3, tone: 'progress'}),
				chapter.fresh && h.span.class('opm-new').attr('aria-hidden', 'true')
			)
		)
}

export function seriesList(h: WebHost, screen: OpmScreen) {
	return h.nav
		.class('opm-series')
		.attr('aria-label', 'Series')
		.children(
			Array.map(listedSeries(screen.shelves), series =>
				screen
					.choose(
						RowLink(
							h,
							Option.some(OpmRoute.print(OpmRoute.Library({params: {}, search: {series: Option.some(series)}})))
						)
							.key(series)
							.class('split-nav')
							.attrs({'aria-current': series === screen.series ? 'page' : undefined}),
						ROW_OPEN,
						() => Option.some(series)
					)
					.children(Icon(h, SERIES_GLYPHS[series], 14), SERIES_NAMES[series])
			)
		)
}

export function chapterList(h: WebHost, screen: OpmScreen) {
	return list(h, {
		key: screen.series,
		rows: section(
			h,
			'chapters',
			'',
			Array.map(screen.chapters.rows, chapter => chapterRow(h, screen, chapter))
		)
	})
}
