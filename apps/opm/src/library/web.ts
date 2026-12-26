import {Array, Option} from 'effect'

import {noneFor} from '@deslop/components/format'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {Empty} from '@deslop/components/web/feedback'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Mark} from '@deslop/components/web/status'
import {Tiles, panelLayout} from '@deslop/components/web/tiles'

import type {OpmScreen} from '#app.ts'

import {CHAPTERS, NO_CHAPTERS, chapterPath, coverSizes} from './screen.ts'
import type {ChapterRow, SectionId} from './screen.ts'

// Every chapter as a panel of a manga page, read from the right: the one being read first and large, with how far, or else the newest; then what is new; then the rest, dimmed once read. The shelf comes first, as `h.lazy` tells its calls apart; the grid stays as drawn while the reader over it turns pages.
function shelfTiles(h: WebHost, shelf: OpmScreen['shelf'], row: OpmScreen['row'], section: SectionId) {
	return Tiles(h, {
		key: shelf.searched ? 'found' : section,
		label: CHAPTERS.label,
		layout: panelLayout(shelf.rows.length),
		rows: Array.map(shelf.rows, chapter => ({chapter, id: chapter.id})),
		tile: (found: {readonly chapter: ChapterRow; readonly id: string}) => ({
			badge: found.chapter.badge,
			dimmed: found.chapter.state === 'read',
			fresh: found.chapter.fresh,
			href: chapterPath(found.chapter.identity, section),
			label: found.chapter.spoken,
			lost: (picture, event) => row.coverFailed(picture, event, found.chapter.identity, found.chapter.cover ?? ''),
			// Its number and its label say which chapter it is.
			mark: Mark(h, {symbol: STATE_SYMBOLS.picture}),
			open: link => row.select(link, ROW_OPEN, found.id),
			progress: found.chapter.progressRatio,
			sizes: Option.getOrUndefined(Option.map(Option.fromUndefinedOr(found.chapter.cover), coverSizes)),
			src: Option.fromUndefinedOr(found.chapter.cover),
			waits: found.chapter.waits
		})
	})
}

// The section's chapters; a search shows what it found across both series.
export function chapterList(h: WebHost, screen: OpmScreen) {
	if (Array.isReadonlyArrayNonEmpty(screen.shelf.rows)) {
		return h.lazy(shelfTiles, screen.shelf, screen.row, screen.section)
	}
	// An empty section is a quiet state, as on the iPhone, not a failure; a search still finds the other series' chapters.
	return screen.shelf.searched
		? Empty(h, {symbol: STATE_SYMBOLS.search, title: noneFor('chapters', screen.query)})
		: Empty(h, {symbol: CHAPTERS.symbol, title: NO_CHAPTERS})
}
