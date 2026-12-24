import {Array, Option} from 'effect'

import type {SidebarItemOptions} from '@deslop/components/native/sidebar'
import {partView, unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {tileList, tilesOf} from '@deslop/components/native/tiles'
import {LOADING, READY} from '@deslop/components/panes'
import {APP_TINTS} from '@deslop/components/tokens'

import type {OpmScreen} from '#app.ts'

import {CHAPTERS, COVER_SHAPE, FILTERS, NO_CHAPTERS, gridOf, newIn} from './screen.ts'
import type {ChapterRow} from './screen.ts'

const FILTER_SYMBOLS = {chapters: 'books.vertical.fill', manga: 'book.closed.fill', webcomic: 'scroll.fill'} as const

// The open Duo shows more of the same grid.
const TILES = {narrow: 3, shape: COVER_SHAPE, wide: 5}

// A cover, dimmed once read and its number in the app's colour while new; the ones begun show how far.
const tile = tilesOf((chapter: ChapterRow) => ({
	dimmed: chapter.muted,
	fresh: chapter.fresh,
	id: chapter.data.id,
	label: chapter.spoken,
	mark: {kind: 'picture', source: chapter.cover},
	progress: chapter.progressRatio,
	symbol: chapter.badge.symbol,
	title: chapter.name,
	value: chapter.badge.label
}))

// The Duo's sidebar chooses what the grid holds: both series, or one alone with how many of its chapters are new.
export function seriesItems(screen: OpmScreen): readonly SidebarItemOptions[] {
	return Array.map(FILTERS, filter => ({
		count: filter.id === 'chapters' ? 0 : newIn(screen.shelves[filter.id]),
		id: filter.id,
		symbol: FILTER_SYMBOLS[filter.id],
		title: filter.label
	}))
}

// Every chapter as its cover: the one being read first and large, then what is new, then the rest.
export function chapterGrid(screen: OpmScreen, theme: Theme) {
	return partView<never>(system, {
		content: () => {
			if (screen.empty) return unavailable<never>(system, {symbol: CHAPTERS.symbol, title: NO_CHAPTERS})
			return tileList<never>({
				accent: APP_TINTS.opm[theme.scheme],
				// A list of its own for each series starts at its own top, however far down the other was.
				key: screen.section,
				lost: screen.row.coverLost,
				open: screen.row.open,
				shape: {...TILES, leads: Option.isSome(screen.shelf.pinned)},
				tiles: Array.map(gridOf(screen.shelf, screen.failedArt), chapter => tile(chapter, undefined)),
				title: screen.notice
			})
		},
		read: Option.getOrElse(screen.failure, () => (screen.waiting ? LOADING : READY)),
		retry: screen.retry
	})
}
