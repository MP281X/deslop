import {Array, HashSet, Option, Predicate, String} from 'effect'

import {couldNotLoad} from '@deslop/components/format'
import {rowList, rowsOf} from '@deslop/components/native/rows'
import type {RowOptions} from '@deslop/components/native/rows'
import type {SidebarItemOptions} from '@deslop/components/native/sidebar'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {APP_TINTS} from '@deslop/components/tokens'

import type {OpmScreen} from '#app'

import {CHAPTERS, FILTERS, LOADING_CHAPTERS, NO_CHAPTERS, gridOf, newCount, newIn} from './screen.ts'
import type {ChapterRow} from './screen.ts'

const FILTER_SYMBOLS = {chapters: 'books.vertical.fill', manga: 'book.closed.fill', webcomic: 'scroll.fill'} as const

// Covers at the shape of a manga page. The open Duo shows more of the same grid.
const TILES = {narrow: 3, shape: 0.71, wide: 5}

// A cover under its number, dimmed once read; the ones begun show how far.
const tile = rowsOf((chapter: ChapterRow, look: {readonly failed: boolean}) => ({
	dimmed: chapter.muted,
	id: chapter.data.id,
	label: chapter.spoken,
	mark: {kind: 'picture', source: look.failed ? undefined : chapter.cover},
	progress: chapter.progressRatio,
	title: chapter.name,
	value: chapter.number
}))

// The grid the first read lands in, so nothing moves when the covers come.
const WAITING: readonly RowOptions[] = Array.makeBy(12, index => ({
	id: `waiting:${index}`,
	label: LOADING_CHAPTERS,
	still: true,
	title: ''
}))

// The Duo's sidebar chooses what the grid holds: both series, or one alone with how many of its chapters are new.
export function seriesItems(screen: OpmScreen): readonly SidebarItemOptions[] {
	return Array.map(FILTERS, filter => {
		const count = filter.id === 'chapters' ? 0 : newIn(screen.shelves[filter.id])
		return {
			count,
			id: filter.id,
			label: count > 0 ? `${filter.label}, ${newCount(count)}` : filter.label,
			mark: {kind: 'symbol', symbol: FILTER_SYMBOLS[filter.id]},
			title: filter.label
		}
	})
}

// Every chapter as its cover: the one being read first and large, then what is new, then the rest.
export function chapterGrid(screen: OpmScreen, theme: Theme) {
	const read = Option.getOrElse(screen.failure, () => (screen.waiting ? LOADING : READY))
	function grid(rows: readonly RowOptions[], options: {readonly leads: boolean}) {
		return rowList<never>({
			accent: APP_TINTS.opm[theme.scheme],
			key: 'chapters',
			open: screen.chapterChosen,
			// Each account and series starts at its own top.
			place: `${screen.owner}:${screen.section}`,
			sections: [
				{
					id: 'chapters',
					rows,
					tiles: {...TILES, leads: options.leads},
					// Said only while the covers are a copy: why, or since when.
					title: screen.notice ?? (String.isEmpty(screen.headLine) ? undefined : screen.headLine)
				}
			],
			theme
		})
	}
	return PaneRead.match(read, {
		Failed: failed =>
			unavailable<never>(system, {
				cause: failed.cause,
				retry: screen.retry,
				symbol: STATE_SYMBOLS.failed,
				title: couldNotLoad(failed.noun)
			}),
		Loading: () => grid(WAITING, {leads: true}),
		Ready: () => {
			if (screen.chapters.empty) return unavailable<never>(system, {symbol: CHAPTERS.symbol, title: NO_CHAPTERS})
			return grid(
				Array.map(gridOf(screen.shelf), chapter =>
					tile(chapter, {
						failed: Predicate.isNotUndefined(chapter.cover) && HashSet.has(screen.failedArt, chapter.cover)
					})
				),
				{leads: Option.isSome(screen.shelf.pinned)}
			)
		}
	})
}
