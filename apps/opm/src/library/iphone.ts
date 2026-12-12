import {Array, HashSet, Number, Option, String, pipe} from 'effect'

import {countOf} from '@deslop/components/format'
import {swipeRow} from '@deslop/components/native/commands'
import {Modifier} from '@deslop/components/native/modifiers'
import {list, row, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {packageView, system} from '@deslop/components/native/swift-ui'
import {LogoTile} from '@deslop/components/native/tile'
import {READY, shownItem} from '@deslop/components/panes'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {SAVED_VIEW} from '@deslop/runtime/client/snapshot'

import type {OpmScreen} from '#app'

import {shelfOrder} from './screen.ts'
import type {ChapterRow} from './screen.ts'

import {SERIES_NAMES} from '#chapters/contract.ts'

// A glyph for each series when it has no cover: a book for the manga and a globe for the web.
const GLYPHS = {manga: 'book.closed.fill', webcomic: 'globe'} as const

// A cover's size in a series row and in a chapter row.
const SERIES_COVER = {height: 42, width: 30}
const CHAPTER_COVER = {height: 48, width: 34}

// A read chapter recedes: its cover dims and its title turns secondary.
const RECEDED = Modifier.cases.opacity.make({value: 0.45})
const HIDDEN = Modifier.cases.accessibilityHidden.make({hidden: true})

// A chapter's cover at its row's size, or the series' glyph in a frame of that size while it has none, so the row keeps its height whichever it draws. A cover that does not load asks for the chapter's art again.
function coverMark(
	screen: OpmScreen,
	scheme: Scheme,
	chapter: ChapterRow,
	options: {readonly quiet: boolean; readonly size: typeof SERIES_COVER}
) {
	const frame = Modifier.cases.frame.make({
		height: Option.some(options.size.height),
		width: Option.some(options.size.width)
	})
	// The row says its chapter once; its cover only decorates.
	const quiet = options.quiet ? [RECEDED, HIDDEN] : [HIDDEN]
	return pipe(
		Option.fromUndefinedOr(chapter.cover),
		Option.filter(src => !HashSet.has(screen.failedArt, src)),
		Option.match({
			onNone: () =>
				system
					.Stack<never>()
					.prop('modifiers', [frame, ...quiet])
					.children(
						LogoTile<never>(system, {scheme, symbol: GLYPHS[chapter.series], tint: palettes[scheme].secondary})
					),
			onSome: src =>
				screen.coverFailed(
					system.sourceImage<never>(src, [frame, Modifier.cases.cornerRadius.make({radius: 6}), ...quiet]),
					'error',
					chapter.data.id,
					src
				)
		})
	)
}

// The home: one section of the series, the one with something new first, each with its newest chapter under its name and how many are new trailing. Beside the open detail, the series it shows is selected before any tap.
export function home(screen: OpmScreen, scheme: Scheme, layout: {readonly beside: boolean}) {
	const hue = palettes[scheme].accent.opm
	const order = shelfOrder(screen.shelves)
	if (Array.isReadonlyArrayEmpty(order)) {
		return unavailable<never>(system, {
			cause: 'New chapters appear the day they’re posted.',
			symbol: 'book.closed',
			title: 'No Chapters'
		})
	}
	return list<never>(system, {
		key: 'home',
		rows: section<never>(
			system,
			'series',
			'',
			Array.map(order, series => {
				const chapters = screen.shelves[series]
				const fresh = Array.countBy(chapters, chapter => chapter.fresh)
				const newest = Array.head(chapters)
				return row<never>(system, {
					action:
						fresh > 0
							? system
									.Text<never>()
									.prop('text', countOf(fresh, 'new', 'new'))
									.prop('modifiers', [
										Modifier.cases.foregroundStyle.make({style: hue}),
										Modifier.cases.monospacedDigit.make({}),
										Modifier.cases.lineLimit.make({limit: 1}),
										Modifier.cases.fixedSize.make({horizontal: true}),
										// The count rolls its digits in place as chapters are read.
										Modifier.cases.contentTransition.make({transitionType: 'numericText'})
									])
							: undefined,
					color: fresh > 0 ? hue : undefined,
					id: series,
					mark: Option.getOrUndefined(
						Option.map(newest, chapter => coverMark(screen, scheme, chapter, {quiet: false, size: SERIES_COVER}))
					),
					name: SERIES_NAMES[series],
					subtitle: Option.getOrUndefined(
						Option.map(newest, chapter =>
							pipe([chapter.data.title, chapter.date], Array.filter(String.isNonEmpty), Array.join(' · '))
						)
					)
				})
			})
		),
		selection: {
			id: shownItem<string>({
				beside: layout.beside,
				chosen: screen.directory.selection,
				opensOn: Option.some(screen.series)
			}),
			select: screen.directory.chosen
		}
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
	return ring<never>().key('ring').prop('value', chapter.ratio).prop('tint', hue).prop('size', 24).prop('label', label)
}

// A chapter: its cover, number, release date and the page you're on, and a ring of how far in you are; a read chapter recedes. A swipe or a long press marks it read or unread.
function chapterRow(screen: OpmScreen, scheme: Scheme, chapter: ChapterRow) {
	const palette = palettes[scheme]
	const quiet = chapter.muted ? palette.secondary : undefined
	return swipeRow(system, {
		actions: Array.fromNullishOr(chapter.mark),
		choose: screen.choose,
		content: row<never>(system, {
			action: chapterRing(scheme, chapter),
			color: chapter.fresh ? palette.accent.opm : quiet,
			id: chapter.data.id,
			mark: coverMark(screen, scheme, chapter, {quiet: chapter.muted, size: CHAPTER_COVER}),
			name: chapter.data.title,
			subtitle: pipe([chapter.date, chapter.progress?.line ?? ''], Array.filter(String.isNonEmpty), Array.join(' · '))
		}),
		id: chapter.data.id,
		tint: palette.accent.opm
	})
}

// The series chosen, else the one the home lists first: its name, large, titles every chapter, newest first. The list alone says when the chapters are loading, failed or none, so the detail waits as placeholder rows and is otherwise empty.
export function detail(screen: OpmScreen, scheme: Scheme, read: {readonly loading: boolean}) {
	return {
		content: () =>
			list<never>(system, {
				key: `chapters:${screen.series}`,
				rows: section<never>(
					system,
					'chapters',
					'',
					Array.map(screen.chapters.rows, chapter => chapterRow(screen, scheme, chapter))
				),
				selection: {id: Option.none(), select: screen.chapterChosen}
			}),
		large: true,
		read: {...READY, loading: read.loading},
		subtitle: screen.offline ? SAVED_VIEW : undefined,
		title: screen.chapters.empty ? '' : SERIES_NAMES[screen.series]
	} satisfies ColumnOptions<never>
}
