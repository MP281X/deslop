import {Array, Function, Option} from 'effect'

import type {SidebarItemOptions} from '@deslop/components/native/sidebar'
import {partView, unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {pagesOf, tileBones, tileList, tilesOf} from '@deslop/components/native/tiles'
import {LOADING, READY} from '@deslop/components/panes'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {APP_TINTS} from '@deslop/components/tokens'

import type {OpmScreen} from '#app.ts'

import {CHAPTERS, FILTERS, NO_CHAPTERS, newIn} from './screen.ts'
import type {ChapterRow} from './screen.ts'

const FILTER_SYMBOLS = {chapters: 'books.vertical', manga: 'book.closed', webcomic: 'scroll'} as const

// A cover, dimmed once read and its number in the app's colour while new; the ones begun show how far.
const tile = tilesOf((chapter: ChapterRow) => ({
	dimmed: chapter.state === 'read',
	fresh: chapter.fresh,
	id: chapter.id,
	label: chapter.spoken,
	mark: {kind: 'picture', source: chapter.cover, symbol: STATE_SYMBOLS.picture, waits: chapter.waits},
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

// Drawn once for a shelf, however often the reader over it turns its pages.
const pageOf = Function.memoize((rows: OpmScreen['shelf']['rows']) => ({
	shape: {pages: pagesOf(rows.length)},
	tiles: Array.map(rows, chapter => tile(chapter, undefined))
}))
const bones = {shape: {pages: pagesOf(40)}, tiles: tileBones(40, {pictures: true})}

// Every chapter as a panel of a manga page, read from the right: the one being read first and large, or else the newest; then what is new; then the rest.
export function chapterGrid(screen: OpmScreen, theme: Theme) {
	function page(drawn: ReturnType<typeof pageOf>) {
		return tileList<never>({
			accent: APP_TINTS.opm[theme.scheme],
			// A list of its own for each series starts at its own top, however far down the other was.
			key: screen.section,
			lost: screen.row.coverLost,
			open: screen.row.open,
			...drawn
		})
	}
	return partView<never>(system, {
		content: () => {
			if (Array.isReadonlyArrayEmpty(screen.shelf.rows)) {
				return unavailable(system, {symbol: CHAPTERS.symbol, title: NO_CHAPTERS})
			}
			return page(pageOf(screen.shelf.rows))
		},
		read: Option.getOrElse(screen.failure, () => (screen.waiting ? LOADING : READY)),
		retry: screen.retry,
		waiting: () => page(bones)
	})
}
