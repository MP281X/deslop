import {Array, Function, HashSet, Option, Predicate, String, pipe} from 'effect'

import {noneFor} from '@deslop/components/format'
import {Modifier} from '@deslop/components/native/modifiers'
import {list, row} from '@deslop/components/native/pane'
import type {TabsOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile, thumbnail} from '@deslop/components/native/tile'
import {iphonePalettes} from '@deslop/components/tokens'

import type {OpmScreen} from '#app'

import {NO_CHAPTERS, SERIES_GLYPHS, listedSeries, matchingChapters} from './screen.ts'
import type {ChapterRow} from './screen.ts'

import {SERIES_NAMES} from '#chapters/contract.ts'

// A chapter's cover in its row, large enough to tell chapters apart at a glance.
const COVER = {height: 48, width: 34}

const HIDDEN = Modifier.cases.accessibilityHidden.make({hidden: true})

// A chapter: its cover, its title, then where the reader stands in it as "Page N of M", else the day it came out, in mono. New is the one filled chip; a read chapter recedes, its words and cover dimmed.
function chapterRow(screen: OpmScreen, theme: Theme, chapter: ChapterRow) {
	return row<never>(system, theme, {
		chip: chapter.fresh ? {label: chapter.status, state: chapter.indicator} : undefined,
		color: chapter.muted ? iphonePalettes[theme.scheme].ink2 : undefined,
		id: chapter.data.id,
		label: chapter.spoken,
		// Its cover, or the series' glyph on the shared tile in a frame of that size while it has none, so the row keeps its height whichever it draws. A cover that does not load asks for the chapter's art again.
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

// The covered list can only be seen during the edge swipe, and rebuilding the entire archive on every decoded page blocks the reader. It keeps the rows down to a screen past the chapter open, so the list's scroll position survives until the reader closes.
function coveredRows(screen: OpmScreen, rows: readonly ChapterRow[]) {
	const open = screen.reader?.id
	if (Predicate.isUndefined(open)) return rows
	return pipe(
		rows,
		Array.findFirstIndex(chapter => chapter.data.id === open),
		Option.getOrElse(Function.constant(0)),
		at => Array.take(rows, at + 20)
	)
}

// What a column shows under whose account; nothing to resume until the account is read.
export function placeOf(screen: OpmScreen, shown: string) {
	return String.isEmpty(screen.owner) ? '' : `${screen.owner}:${shown}`
}

// The series' tabs: Manga and Webcomic, each with its glyph, while both are listed.
export function seriesTabs(screen: OpmScreen) {
	const listed = listedSeries(screen.shelves)
	if (listed.length < 2) return undefined
	return {
		choose: screen.choose,
		items: Array.map(listed, series => ({id: series, label: SERIES_NAMES[series], symbol: SERIES_GLYPHS[series]})),
		selected: screen.series
	} satisfies TabsOptions
}

// The series' chapters as one plain list, newest first; the tab bar's search narrows them by number or name.
export function chapterList(screen: OpmScreen, theme: Theme) {
	if (screen.chapters.empty) return unavailable<never>(system, {symbol: 'book.closed', title: NO_CHAPTERS})
	const rows = matchingChapters(screen.chapters.rows, screen.query)
	if (Array.isReadonlyArrayEmpty(rows)) {
		return unavailable<never>(system, {symbol: 'magnifyingglass', title: noneFor('chapters', screen.query)})
	}
	return list<never>(system, {
		key: `chapters:${screen.series}`,
		rows: Array.map(coveredRows(screen, rows), chapter => chapterRow(screen, theme, chapter)),
		selection: {id: Option.none(), select: screen.chapterChosen}
	})
}
