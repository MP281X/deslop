import {Array, HashSet, Number, Option, pipe} from 'effect'

import {compactCountFormat} from '@deslop/components/format'
import {command, contextMenu} from '@deslop/components/native/commands'
import {seriesHero} from '@deslop/components/native/hero'
import {Modifier} from '@deslop/components/native/modifiers'
import {list, row, rowAction, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {packageView, system} from '@deslop/components/native/swift-ui'
import {LogoTile} from '@deslop/components/native/tile'
import type {PaneRead} from '@deslop/components/panes'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {SAVED_VIEW} from '@deslop/runtime/client/snapshot'

import type {OpmScreen} from '#app'

import {resumeTarget} from './screen.ts'
import type {ChapterRow} from './screen.ts'

import {SERIES_NAMES, Series} from '#chapters/contract.ts'
import type {ChapterKey} from '#chapters/contract.ts'

// A glyph for each series when it has no cover: a book for the manga and a globe for the web.
const GLYPHS = {manga: 'book.closed.fill', webcomic: 'globe'} as const

const SECONDARY = Modifier.cases.foregroundStyle.make({style: {hierarchical: 'secondary'}})

// A series on the home: the cover of its newest chapter, how many chapters are new, and how many it has.
type Shelf = {
	readonly cover: Option.Option<{readonly id: ChapterKey; readonly src: string}>
	readonly fresh: number
	readonly series: Series
	readonly total: number
}

// The home: the series with something new first, then the other series.
export function home(screen: OpmScreen, scheme: Scheme) {
	const hue = palettes[scheme].accent.opm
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
							Modifier.cases.frame.make({height: Option.some(42), width: Option.some(30)}),
							Modifier.cases.cornerRadius.make({radius: 6})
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
	return list<never>(system, {
		key: 'home',
		rows: [
			Array.isReadonlyArrayNonEmpty(needs) && section<never>(system, 'answer', '', Array.map(needs, seriesRow)),
			Array.isReadonlyArrayNonEmpty(calm) && section<never>(system, 'series', 'Series', Array.map(calm, seriesRow))
		],
		selection: {id: screen.directory.selection, select: screen.directory.chosen}
	})
}

// The chapter's place as one smooth ring, drawn by OPM's own SwiftUI view at the size of a row's mark.
const ring = packageView<{label: string; size: number; tint: string; value: number}>(
	'ChapterRingView',
	{},
	'ChapterActivities'
)

// The ring fills as pages are read and stands whole once the chapter is read, quiet then.
function chapterRing(scheme: Scheme, chapter: ChapterRow) {
	const percent = Number.round(chapter.ratio * 100, 0)
	const filling = chapter.ratio >= 1 ? 'Read' : `${percent}% read`
	const unread = chapter.fresh ? 'New' : 'Unread'
	const label = chapter.ratio > 0 ? filling : unread
	const hue = chapter.muted ? palettes[scheme].secondary : palettes[scheme].accent.opm
	// OPM's own smooth ring, at the size of a row's mark.
	return ring<never>().key('ring').prop('value', chapter.ratio).prop('tint', hue).prop('size', 22).prop('label', label)
}

// A chapter: its cover, number and release date, and a ring of how far in you are; a swipe or a long press marks it read or unread.
function chapterRow(screen: OpmScreen, scheme: Scheme, chapter: ChapterRow) {
	const palette = palettes[scheme]
	const quiet = chapter.muted ? palette.secondary : undefined
	const color = chapter.fresh ? Option.some(palette.accent.opm) : Option.fromUndefinedOr(quiet)
	const labeled = system
		.Labeled<never>()
		.key(chapter.data.id)
		.prop('modifiers', [
			Modifier.cases.tag.make({tag: chapter.data.id}),
			Modifier.cases.contentShape.make({shape: 'rectangle'}),
			Modifier.cases.alignmentGuide.make({guide: 'listRowSeparatorLeading', value: 0})
		])
		.children(
			system
				.Slot<never>()
				.prop('name', 'label')
				.children(
					system
						.Stack<never>()
						.prop('spacing', 12)
						.children(
							pipe(
								Option.fromUndefinedOr(chapter.cover),
								Option.filter(found => !HashSet.has(screen.failedArt, found)),
								Option.match({
									onNone: () =>
										LogoTile<never>(system, {scheme, symbol: GLYPHS[chapter.series], tint: palettes[scheme].secondary}),
									onSome: found =>
										screen.coverFailed(
											system.sourceImage<never>(found, [
												Modifier.cases.frame.make({height: Option.some(48), width: Option.some(34)}),
												Modifier.cases.cornerRadius.make({radius: 6})
											]),
											'error',
											chapter.data.id,
											found
										)
								})
							),
							system
								.Column<never>()
								.prop('alignment', 'leading')
								.prop('spacing', 1)
								.children(
									system
										.Text<never>()
										.prop('text', chapter.data.title)
										.prop('modifiers', [
											Modifier.cases.font.make({textStyle: Option.some('body')}),
											...Option.match(color, {
												onNone: () => [],
												onSome: hue => [Modifier.cases.foregroundStyle.make({style: hue})]
											})
										]),
									chapter.date !== '' &&
										system
											.Text<never>()
											.prop('text', chapter.date)
											.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('caption')}), SECONDARY])
								)
						)
				),
			system.Slot<never>().prop('name', 'content').children(chapterRing(scheme, chapter))
		)
	if (chapter.mark === undefined) return labeled
	return system
		.Swipe<never>()
		.key(chapter.data.id)
		.prop('modifiers', [Modifier.cases.tag.make({tag: chapter.data.id})])
		.children(
			contextMenu(system, labeled, [chapter.mark], screen.choose),
			system
				.Slot<never>()
				.prop('name', 'actions')
				.prop('extraProps', {allowsFullSwipe: true, edge: 'trailing'})
				.children(command<never>(system, chapter.mark, screen.choose, {swiped: true}))
		)
}

// The series chosen, else the one the home leaves beside it: series hero over every chapter, newest first.
export function detail(screen: OpmScreen, scheme: Scheme, read: PaneRead) {
	const hue = palettes[scheme].accent.opm
	return {
		content: () => {
			if (screen.chapters.empty) return system.Unavailable<never>().prop('title', 'No Chapters')
			const fresh = Array.countBy(screen.chapters.rows, chapter => chapter.fresh)
			const target = resumeTarget(screen.chapters.rows)
			const cover = Option.flatMap(Array.head(screen.chapters.rows), chapter =>
				pipe(
					Option.fromUndefinedOr(chapter.cover),
					Option.filter(src => !HashSet.has(screen.failedArt, src)),
					Option.map(src => ({id: chapter.data.id, src}))
				)
			)
			const summary =
				fresh > 0
					? `${compactCountFormat.format(fresh)} new · ${compactCountFormat.format(screen.chapters.rows.length)} chapters`
					: `${compactCountFormat.format(screen.chapters.rows.length)} chapters`
			return list<never>(system, {
				key: `chapters:${screen.series}`,
				rows: [
					seriesHero<never>(system, {
						action: Option.getOrUndefined(
							Option.map(target, chapter =>
								rowAction<never>(
									system,
									{
										disabled: false,
										hue,
										label:
											chapter.progress === undefined ? `Read Ch. ${chapter.number}` : `Continue Ch. ${chapter.number}`
									},
									el => screen.selection.select(el, 'buttonPress', chapter.data.id)
								)
							)
						),
						cover: Option.match(cover, {
							onNone: () =>
								LogoTile<never>(system, {scheme, symbol: GLYPHS[screen.series], tint: palettes[scheme].secondary}),
							onSome: found =>
								screen.coverFailed(
									system.sourceImage<never>(found.src, [
										Modifier.cases.frame.make({height: Option.some(76), width: Option.some(54)}),
										Modifier.cases.cornerRadius.make({radius: 8})
									]),
									'error',
									found.id,
									found.src
								)
						}),
						subtitle: summary,
						title: SERIES_NAMES[screen.series]
					}),
					section<never>(
						system,
						'chapters',
						'Chapters',
						Array.map(screen.chapters.rows, chapter => chapterRow(screen, scheme, chapter))
					)
				],
				selection: {id: Option.none(), select: screen.chapterChosen}
			})
		},
		read,
		subtitle: screen.offline ? SAVED_VIEW : undefined,
		// The hero names the series; without chapters the bar does.
		title: screen.chapters.empty ? SERIES_NAMES[screen.series] : ''
	} satisfies ColumnOptions<never>
}
