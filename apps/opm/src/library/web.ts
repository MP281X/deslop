import {Array, Option, String} from 'effect'

import {noneFor} from '@deslop/components/format'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {Empty} from '@deslop/components/web/feedback'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Tiles, panelLayout} from '@deslop/components/web/tiles'

import type {OpmScreen} from '#app.ts'

import {CHAPTERS, NO_CHAPTERS, chapterPath, coverSizes} from './screen.ts'
import type {ChapterRow} from './screen.ts'

// Every chapter as a panel of a manga page, read from the right: the one being read first and large, with how far, or else the newest; then what is new; then the rest, dimmed once read. The shelf comes first, as `h.lazy` tells its calls apart; the grid stays as drawn while the reader over it turns pages.
function shelfTiles(h: WebHost, shelf: OpmScreen['shelf'], row: OpmScreen['row'], reading: string) {
	return Tiles(h, {
		key: shelf.searched ? 'found' : shelf.section,
		label: CHAPTERS.label,
		layout: panelLayout(shelf.rows.length),
		opened: Option.liftPredicate(reading, String.isNonEmpty),
		rows: Array.map(shelf.rows, chapter => ({chapter, id: chapter.id})),
		tile: (found: {readonly chapter: ChapterRow; readonly id: string}) => ({
			badge: found.chapter.badge,
			dimmed: found.chapter.state === 'read',
			fresh: found.chapter.fresh,
			href: chapterPath(found.chapter.identity, shelf.section),
			label: found.chapter.spoken,
			lost: (picture, event) =>
				row.coverLost(picture, event, {chapter: found.chapter.identity, src: found.chapter.cover ?? ''}),
			open: link => row.open(link, ROW_OPEN, found.chapter.identity),
			progress: found.chapter.progressRatio,
			sizes: Option.getOrUndefined(Option.map(Option.fromUndefinedOr(found.chapter.cover), coverSizes)),
			src: Option.fromUndefinedOr(found.chapter.cover),
			waits: found.chapter.waits
		}),
		words: found => [found.chapter.badge.label]
	})
}

// The section's chapters; a search shows what it found across both series.
export function chapterList(h: WebHost, screen: OpmScreen) {
	if (Array.isReadonlyArrayNonEmpty(screen.shelf.rows)) {
		// By its text, as `h.lazy` takes another `Option` for a change.
		return h.lazy(shelfTiles, screen.shelf, screen.row, screen.reader?.reading ?? '')
	}
	// An empty section is a quiet state, as on the iPhone, not a failure; a search still finds the other series' chapters.
	return screen.shelf.searched
		? Empty(h, {symbol: STATE_SYMBOLS.search, title: noneFor('chapters', screen.query)})
		: Empty(h, {symbol: CHAPTERS.symbol, title: NO_CHAPTERS})
}
