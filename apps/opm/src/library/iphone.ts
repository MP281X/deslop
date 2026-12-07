import {Array, HashSet, Number, Option, Order, pipe} from 'effect'

import {HEADROOM, bars} from '@deslop/components/board'
import {command, contextMenu} from '@deslop/components/native/expo-ui'
import {system} from '@deslop/components/native/grouped'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState} from '@deslop/components/native/mirror'
import type {MirrorOptions} from '@deslop/components/native/mirror'
import {chartCell, list, rangeRow, row, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/pane'
import {LogoTile} from '@deslop/components/native/tile'
import type {PaneRead} from '@deslop/components/panes'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {SAVED_VIEW} from '@deslop/runtime/client/snapshot'
import {compactCountFormat} from '@deslop/runtime/shared/format'

import type {OpmScreen} from '#app'

import {Range} from './screen.ts'
import type {ChapterRow} from './screen.ts'

import {SERIES_NAMES, Series} from '#chapters/contract.ts'
import type {ChapterKey} from '#chapters/contract.ts'

// A glyph for each series when it has no cover: a book for the manga and a globe for the web.
const GLYPHS = {manga: 'book.closed.fill', webcomic: 'globe'} as const

// A series on the home: the cover of its newest chapter, how many chapters are new, and how many it has.
type Shelf = {
	readonly cover: Option.Option<{readonly id: ChapterKey; readonly src: string}>
	readonly fresh: number
	readonly series: Series
	readonly total: number
}

// The home: the series with something new first, the range and the chart of chapters over it, then the other series.
export function home(h: PhoneHost, screen: OpmScreen, scheme: Scheme) {
	const hue = palettes[scheme].accent.opm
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
			}
		}),
		Array.filter(shelf => shelf.total > 0)
	)
	if (Array.isReadonlyArrayEmpty(shelves)) return system.Unavailable<never>().prop('title', 'No Chapters')
	function seriesRow(shelf: Shelf) {
		return row<never>(system, {
			color: shelf.fresh > 0 ? hue : undefined,
			id: shelf.series,
			mark: Option.match(shelf.cover, {
				onNone: () => LogoTile<never>(system, {scheme, symbol: GLYPHS[shelf.series], tint: palettes[scheme].secondary}),
				// A cover that does not load asks for the chapter's art again.
				onSome: cover =>
					screen.coverFailed(
						system.sourceImage<never>(cover.src, [
							{$type: 'frame', height: 42, width: 30},
							{$type: 'cornerRadius', radius: 6}
						]),
						'error',
						cover.id,
						cover.src
					)
			}),
			name: SERIES_NAMES[shelf.series],
			value: shelf.fresh > 0 ? compactCountFormat.format(shelf.fresh) : undefined
		})
	}
	const needs = Array.filter(shelves, shelf => shelf.fresh > 0)
	const calm = Array.filter(shelves, shelf => shelf.fresh === 0)
	return BoardState(h, {
		key: 'board',
		props: {first: screen.releases.first, span: Option.some(screen.range)},
		view: state => {
			// The day a finger is on, else the whole range: the total follows it.
			const total = pipe(
				Option.fromUndefinedOr(state.slot),
				Option.map(slot => slot - screen.releases.first),
				Option.flatMap(at => Array.get(screen.releases.counts, at)),
				Option.getOrElse(() => Number.sumAll(screen.releases.counts))
			)
			return list<never>(system, {
				key: 'home',
				rows: [
					Array.isReadonlyArrayNonEmpty(needs) && section<never>(system, 'answer', '', Array.map(needs, seriesRow)),
					rangeRow<never>(system, {choose: screen.choose, ranges: Range.literals, selected: screen.range}),
					chartCell<never>(system, {
						chart: {
							down: [],
							readouts: screen.releases.labels,
							slots: screen.releases.counts.length,
							span: screen.range,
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
								bars(at, [{color: hue, value: count}], peak * HEADROOM, count / peak)
							)
						} satisfies MirrorOptions,
						pick: state.pick,
						total: Option.some({unit: 'chapters', value: compactCountFormat.format(total)})
					}),
					Array.isReadonlyArrayNonEmpty(calm) && section<never>(system, 'series', 'Series', Array.map(calm, seriesRow))
				],
				selection: {id: screen.directory.selection, select: screen.directory.chosen}
			})
		}
	})
}

// A chapter: its number, a dot while it is new, and how far in you are; a swipe or a long press marks it read or unread.
function chapterRow(screen: OpmScreen, scheme: Scheme, chapter: ChapterRow) {
	const palette = palettes[scheme]
	const quiet = chapter.muted ? palette.secondary : undefined
	const labeled = row<never>(system, {
		color: chapter.fresh ? palette.accent.opm : quiet,
		id: chapter.data.id,
		// Every row keeps the dot's place, so the numbers line up.
		mark: system
			.Image<never>()
			.prop('size', 8)
			.prop('systemName', 'circle.fill')
			.prop('modifiers', [
				{$type: 'foregroundStyle', style: {color: palette.accent.opm, type: 'color'}},
				{$type: 'opacity', opacity: chapter.fresh ? 1 : 0},
				{$type: 'accessibilityLabel', label: 'New'},
				{$type: 'accessibilityHidden', hidden: !chapter.fresh}
			]),
		name: chapter.data.title,
		value: chapter.progress?.text
	})
	if (chapter.mark === undefined) return labeled
	return system
		.Swipe<never>()
		.key(chapter.data.id)
		.prop('modifiers', [{$type: 'tag', tag: chapter.data.id}])
		.children(
			contextMenu(system, labeled, [chapter.mark], screen.choose, Option.none()),
			system
				.Slot<never>()
				.prop('name', 'actions')
				.prop('extraProps', {allowsFullSwipe: true, edge: 'trailing'})
				.children(command<never>(system, chapter.mark, screen.choose, {swiped: true}))
		)
}

// The series chosen, else the one the home leaves beside it: every chapter, newest first.
export function detail(screen: OpmScreen, scheme: Scheme, read: PaneRead) {
	return {
		content: () =>
			screen.chapters.empty
				? system.Unavailable<never>().prop('title', 'No Chapters')
				: list<never>(system, {
						key: `chapters:${screen.series}`,
						rows: [
							section<never>(
								system,
								'chapters',
								'',
								Array.map(screen.chapters.rows, chapter => chapterRow(screen, scheme, chapter))
							)
						],
						selection: {id: Option.none(), select: screen.chapterChosen}
					}),
		read,
		subtitle: screen.offline ? SAVED_VIEW : undefined,
		title: SERIES_NAMES[screen.series]
	} satisfies ColumnOptions<never>
}
