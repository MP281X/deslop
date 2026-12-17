import {Array, Function, HashSet, Option, Predicate, String, pipe} from 'effect'

import {Modifier} from '@deslop/components/native/modifiers'
import {jumpBar} from '@deslop/components/native/page'
import {list, meter, row, section} from '@deslop/components/native/pane'
import type {ColumnLayout} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {NO_SEPARATOR, system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile, thumbnail} from '@deslop/components/native/tile'
import {iphonePalettes} from '@deslop/components/tokens'

import type {OpmScreen} from '#app'

import {CONTINUE_READING, NO_CHAPTERS, SERIES_GLYPHS, continued, listedSeries} from './screen.ts'
import type {ChapterRow} from './screen.ts'

import {SERIES_NAMES} from '#chapters/contract.ts'
import type {Series} from '#chapters/contract.ts'
import {CONTINUED} from '#navigation/screen.ts'

// A chapter's cover in its row, the web's 34 by 48, large enough to tell chapters apart at a glance.
const COVER = {height: 48, width: 34}

const HIDDEN = Modifier.cases.accessibilityHidden.make({hidden: true})

// The row says the chapter once, with its state and where it stands; its cover and ring only decorate.
function spoken(chapter: ChapterRow) {
	return pipe(
		[chapter.display, chapter.status, chapter.progress?.line ?? chapter.date],
		Array.filter(String.isNonEmpty),
		Array.join(', ')
	)
}

// A chapter: its cover, its title, then where the reader stands in it, else the day it came out, in mono. A chapter part read ends in its ring; a new one in the web's New chip. A read one recedes.
function chapterRow(screen: OpmScreen, theme: Theme, chapter: ChapterRow, id: string) {
	return row<never>(system, theme, {
		// The row's label already says where the reader stands, so the ring carries none and VoiceOver skips it.
		action:
			chapter.state === 'reading'
				? meter<never>(system, theme.scheme, chapter.ratio, {label: '', ring: {size: 20, symbol: ''}, tone: 'progress'})
				: undefined,
		chip: chapter.fresh ? {label: chapter.status, state: chapter.indicator} : undefined,
		color: chapter.muted ? iphonePalettes[theme.scheme].ink2 : undefined,
		id,
		label: spoken(chapter),
		// Its cover, or the series' glyph on the shared tile in a frame of that size while it has none, so the row keeps its height whichever it draws. A cover that does not load asks for the chapter's art again. A read chapter's cover recedes.
		mark: pipe(
			Option.fromUndefinedOr(chapter.cover),
			Option.filter(src => String.isNonEmpty(src) && !HashSet.has(screen.failedArt, src)),
			Option.match({
				onNone: () =>
					system
						.Stack<never>()
						.prop('modifiers', [
							Modifier.cases.frame.make({height: Option.some(COVER.height), width: Option.some(COVER.width)}),
							Modifier.cases.opacity.make({value: chapter.muted ? 0.45 : 1}),
							HIDDEN
						])
						.children(
							LogoTile<never>(system, {
								scheme: theme.scheme,
								symbol: SERIES_GLYPHS[chapter.series],
								tint: iphonePalettes[theme.scheme].ink2
							})
						),
				onSome: src =>
					screen.coverFailed(
						thumbnail<never>(system, src, {
							...COVER,
							background: iphonePalettes[theme.scheme].tile,
							dim: chapter.muted,
							progress: true
						}),
						'error',
						chapter.identity,
						src
					)
			})
		),
		name: chapter.data.title,
		subtitle: chapter.progress?.line ?? chapter.date,
		subtitleMono: true
	})
}

export function seriesList(screen: OpmScreen, theme: Theme) {
	return list<never>(system, {
		key: 'series',
		rows: Array.map(listedSeries(screen.shelves), series =>
			row<never>(system, theme, {
				id: series,
				mark: system.Image<never>().prop('systemName', SERIES_GLYPHS[series]).prop('modifiers', [HIDDEN]),
				name: SERIES_NAMES[series]
			})
		),
		selection: {id: Option.some(screen.series), select: screen.seriesChosen}
	})
}

// The covered list can only be seen during the edge swipe, and rebuilding the entire archive on every decoded page blocks the reader. It keeps the rows down to a screen past the chapter open, so the list's scroll position survives until the reader closes.
function coveredRows(screen: OpmScreen) {
	const open = screen.reader?.id
	if (Predicate.isUndefined(open)) return screen.chapters.rows
	return pipe(
		screen.chapters.rows,
		Array.findFirstIndex(chapter => chapter.data.id === open),
		Option.getOrElse(Function.constant(0)),
		at => Array.take(screen.chapters.rows, at + 20)
	)
}

// What a column shows under whose account; nothing to resume until the account is read.
export function placeOf(screen: OpmScreen, shown: string) {
	return String.isEmpty(screen.owner) ? '' : `${screen.owner}:${shown}`
}

// Folded, the series sit at the thumb as glass capsules over the list's foot; open, the sidebar lists them.
function seriesBar(screen: OpmScreen) {
	const listed = listedSeries(screen.shelves)
	if (listed.length < 2) return undefined
	return jumpBar<never, Series>(system, {
		choose: (el, series) => screen.choose(el, 'buttonPress', () => Option.some(series)),
		parts: Array.map(listed, series => ({id: series, label: SERIES_NAMES[series]})),
		selected: screen.series
	})
}

// The series chosen, else the one to pick up: the chapter to continue pinned first, then every chapter, newest first, under the series' name.
export function chapterList(screen: OpmScreen, theme: Theme, layout: ColumnLayout) {
	if (screen.chapters.empty) return unavailable<never>(system, {symbol: 'book.closed', title: NO_CHAPTERS})
	const resume = continued(screen.chapters.rows)
	const bar = layout.beside ? undefined : seriesBar(screen)
	// Room under the last chapter for the series bar floating over it.
	const foot =
		Predicate.isNotUndefined(bar) &&
		system
			.Spacer<never>()
			.key('foot')
			.prop('modifiers', [Modifier.cases.frame.make({height: Option.some(56)}), NO_SEPARATOR, HIDDEN])
	const chapters = list<never>(system, {
		key: `chapters:${screen.series}`,
		rows: [
			...Option.toArray(
				Option.map(resume, chapter =>
					section<never>(
						system,
						'continue',
						CONTINUE_READING,
						chapterRow(screen, theme, chapter, `${CONTINUED}${chapter.data.id}`)
					)
				)
			),
			section<never>(
				system,
				'chapters',
				Option.isSome(resume) ? 'Chapters' : '',
				[...Array.map(coveredRows(screen), chapter => chapterRow(screen, theme, chapter, chapter.data.id)), foot],
				Option.isSome(resume) ? {count: screen.chapters.rows.length} : {}
			)
		],
		selection: {id: Option.none(), select: screen.chapterChosen}
	})
	if (Predicate.isUndefined(bar)) return chapters
	return system.Overlay<never>().prop('alignment', 'bottom').children(chapters, bar)
}
