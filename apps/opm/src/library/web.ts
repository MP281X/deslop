import {Array, Function, HashSet, Number, Option, Order, pipe} from 'effect'

import type {Html} from 'effect/ui/html'

import {HEADROOM, bars} from '@deslop/components/board'
import type {PaneRead} from '@deslop/components/panes'
import {ROW_OPEN} from '@deslop/components/web/menu'
import {BoardState} from '@deslop/components/web/mirror'
import type {MirrorOptions} from '@deslop/components/web/mirror'
import {chartCell, list, row, section} from '@deslop/components/web/split'
import type {ColumnOptions, RowMark} from '@deslop/components/web/split'
import {SAVED_VIEW} from '@deslop/runtime/client/snapshot'
import {compactCountFormat} from '@deslop/runtime/shared/format'

import type {OpmScreen} from '#app'

import {OpmRoute} from './screen.ts'
import type {ChapterRow} from './screen.ts'

import {SERIES_NAMES, Series} from '#chapters/contract.ts'
import type {ChapterKey} from '#chapters/contract.ts'

const HUE = 'var(--design-accent-opm)'
const QUIET = 'var(--design-secondary)'

// The series as glyphs, a book for the manga and a globe for the web.
const GLYPHS = {
	manga:
		"url(\"data:image/svg+xml,%3Csvg%20xmlns%3D'http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg'%20viewBox%3D'0%200%2024%2024'%20fill%3D'none'%20stroke%3D'black'%20stroke-width%3D'2'%20stroke-linecap%3D'round'%20stroke-linejoin%3D'round'%3E%3Cpath%20d%3D'M6%203h12a1%201%200%200%201%201%201v16a1%201%200%200%201-1%201H6a2%202%200%200%201-2-2V5a2%202%200%200%201%202-2z'%2F%3E%3Cpath%20d%3D'M8%203v18'%2F%3E%3C%2Fsvg%3E\")",
	webcomic:
		"url(\"data:image/svg+xml,%3Csvg%20xmlns%3D'http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg'%20viewBox%3D'0%200%2024%2024'%20fill%3D'none'%20stroke%3D'black'%20stroke-width%3D'2'%20stroke-linecap%3D'round'%20stroke-linejoin%3D'round'%3E%3Ccircle%20cx%3D'12'%20cy%3D'12'%20r%3D'9'%2F%3E%3Cpath%20d%3D'M3%2012h18'%2F%3E%3Cpath%20d%3D'M12%203c3%203%203%2015%200%2018M12%203c-3%203-3%2015%200%2018'%2F%3E%3C%2Fsvg%3E\")"
} as const

// A series on the home: the cover of its newest chapter, how many chapters are new, and how many it has.
type Shelf = {
	readonly cover: Option.Option<{readonly id: ChapterKey; readonly src: string}>
	readonly fresh: number
	readonly series: Series
	readonly total: number
}

// A series' row: its cover, or its glyph while the cover waits or failed, and in the app's colour with how many are new.
function seriesRow(h: Html.H<never>, screen: OpmScreen, shelf: Shelf) {
	const mark: RowMark = Option.isSome(screen.directory.selection) ? 'chosen' : 'shown'
	return row(h, {
		active: screen.series === shelf.series ? mark : undefined,
		color: shelf.fresh > 0 ? HUE : undefined,
		id: shelf.series,
		link: {
			href: OpmRoute.print(OpmRoute.Library({params: {}, search: {series: Option.some(shelf.series)}})),
			open: link => screen.choose(link, ROW_OPEN, () => Option.some(shelf.series))
		},
		mark: Option.match(shelf.cover, {
			onNone: () =>
				h.span
					.class('design-tile split-glyph')
					.attr('aria-hidden', 'true')
					.style({'--split-glyph': GLYPHS[shelf.series], '--tile-tint': QUIET})
					.children(h.i),
			// A cover that does not load asks for the chapter's art again.
			onSome: cover =>
				screen.coverFailed(
					h.img.key(cover.src).class('split-cover').attrs({alt: '', referrerpolicy: 'no-referrer', src: cover.src}),
					'error',
					cover.id,
					cover.src
				)
		}),
		name: SERIES_NAMES[shelf.series],
		value: shelf.fresh > 0 ? compactCountFormat.format(shelf.fresh) : undefined
	})
}

// The home: the series with something new first, the chart of chapters over the range, then the other series.
export function home(h: Html.H<never>, screen: OpmScreen) {
	const last = screen.releases.counts.length - 1
	const middle = Math.floor(last / 2)
	const peak = pipe(screen.releases.counts, Array.prepend(1), Array.max(Order.Number))
	const shelves = pipe(
		Series.literals,
		Array.map(series => {
			const chapters = screen.shelves[series]
			return {
				cover: Option.flatMap(Array.head(chapters), chapter =>
					pipe(
						Option.fromUndefinedOr(chapter.cover),
						// A cover that failed shows the series' glyph until its repair brings another.
						Option.filter(src => !HashSet.has(screen.failedArt, src)),
						Option.map(src => ({id: chapter.data.id, src}))
					)
				),
				fresh: Array.countBy(chapters, chapter => chapter.fresh),
				series,
				total: chapters.length
			} satisfies Shelf
		}),
		Array.filter(shelf => shelf.total > 0)
	)
	const needs = Array.filter(shelves, shelf => shelf.fresh > 0)
	const calm = Array.filter(shelves, shelf => shelf.fresh === 0)
	return BoardState(h, {
		key: 'home',
		props: {first: screen.releases.first, range: screen.range},
		view: state => {
			// The day chosen, else the whole range: the total follows it.
			const picked = pipe(
				Option.fromUndefinedOr(state.slot),
				Option.map(slot => slot - screen.releases.first),
				Option.filter(Number.between({maximum: last, minimum: 0}))
			)
			const index = Option.getOrElse(picked, () => last)
			const total = pipe(
				picked,
				Option.flatMap(at => Array.get(screen.releases.counts, at)),
				Option.getOrElse(() => Number.sumAll(screen.releases.counts))
			)
			const unit = total === 1 ? 'chapter' : 'chapters'
			const day = pipe(screen.releases.labels, Array.get(index), Option.getOrElse(Function.constant('')))
			return list(h, {
				key: 'home',
				rows: [
					Array.isReadonlyArrayNonEmpty(needs) &&
						section(
							h,
							'answer',
							'',
							Array.map(needs, shelf => seriesRow(h, screen, shelf))
						),
					chartCell(h, {
						chart: {
							down: [],
							grid: value => compactCountFormat.format(value),
							height: '120px',
							label: `Chapters, last ${screen.range}`,
							moment: {index, text: `${day}, ${screen.releases.counts[index] ?? 0}`},
							picked: Option.getOrUndefined(picked),
							slots: screen.releases.counts.length,
							ticks: [
								{label: Array.headNonEmpty(screen.releases.labels), x: 0},
								...pipe(
									Array.get(screen.releases.labels, middle),
									Option.map(label => ({label, x: middle})),
									Option.toArray
								),
								{label: 'now', x: last}
							],
							up: Array.flatMap(screen.releases.counts, (count, at) =>
								bars(at, [{color: HUE, value: count}], peak * HEADROOM, count / peak)
							),
							watch: state.watch
						} satisfies MirrorOptions,
						total: Option.some({
							unit: Option.match(picked, {onNone: () => unit, onSome: () => `${unit} on ${day}`}),
							value: compactCountFormat.format(total)
						})
					}),
					Array.isReadonlyArrayNonEmpty(calm) &&
						section(
							h,
							'series',
							'Series',
							Array.map(calm, shelf => seriesRow(h, screen, shelf))
						)
				]
			})
		}
	})
}

// A chapter: its number, a dot while it is new, and how far in you are.
function chapterRow(h: Html.H<never>, screen: OpmScreen, chapter: ChapterRow) {
	const quiet = chapter.muted ? QUIET : undefined
	return row(h, {
		color: chapter.fresh ? HUE : quiet,
		id: chapter.data.id,
		link: {
			href: screen.href(chapter.data.id) ?? '',
			open: link => screen.selection.select(link, ROW_OPEN, chapter.data.id)
		},
		mark: h.span
			.class('split-dot')
			.attrs({'aria-label': chapter.fresh ? 'New' : undefined, 'data-quiet': chapter.fresh ? undefined : ''})
			.style({'--split-hue': HUE}),
		name: chapter.data.title,
		value: chapter.progress?.text
	})
}

// The series chosen, else the one the home leaves beside it: every chapter, newest first.
export function detail(h: Html.H<never>, screen: OpmScreen, read: PaneRead) {
	return {
		content: () =>
			list(h, {
				key: `chapters:${screen.series}`,
				rows: section(
					h,
					'chapters',
					'',
					Array.map(screen.chapters.rows, chapter => chapterRow(h, screen, chapter))
				)
			}),
		read,
		subtitle: screen.offline ? SAVED_VIEW : undefined,
		title: SERIES_NAMES[screen.series]
	} satisfies ColumnOptions<never>
}
