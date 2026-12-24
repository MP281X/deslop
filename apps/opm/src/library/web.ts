import {Array, Option} from 'effect'

import {noneFor} from '@deslop/components/format'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {Empty} from '@deslop/components/web/feedback'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Tiles} from '@deslop/components/web/tiles'

import type {OpmScreen} from '#app.ts'

import {CHAPTERS, COVER_SHAPE, NO_CHAPTERS, chapterPath, gridOf} from './screen.ts'
import type {ChapterRow, SectionId} from './screen.ts'

// Every chapter as its cover: the one being read first and large, with how far; then what is new; then the rest, dimmed once read. The shelf comes first, as `h.lazy` tells its calls apart; the grid stays as drawn while the reader over it turns pages.
function shelfTiles(
	h: WebHost,
	shelf: OpmScreen['shelf'],
	row: OpmScreen['row'],
	section: SectionId,
	failedArt: OpmScreen['failedArt']
) {
	return Tiles(h, {
		key: Option.isSome(shelf.found) ? 'found' : section,
		label: CHAPTERS.label,
		leads: Option.isSome(shelf.pinned),
		rows: Array.map(gridOf(shelf, failedArt), chapter => ({chapter, id: chapter.data.id})),
		shape: COVER_SHAPE,
		tile: (found: {readonly chapter: ChapterRow; readonly id: string}) => ({
			badge: found.chapter.badge,
			dimmed: found.chapter.muted,
			fresh: found.chapter.fresh,
			href: chapterPath({number: found.chapter.data.number, series: found.chapter.series}, section),
			label: found.chapter.spoken,
			lost: (picture, event) => row.coverFailed(picture, event, found.chapter.identity, found.chapter.cover ?? ''),
			open: link => row.select(link, ROW_OPEN, found.id),
			progress: found.chapter.progressRatio,
			src: Option.fromUndefinedOr(found.chapter.cover),
			title: found.chapter.name
		})
	})
}

// The section's chapters; a search shows what it found across both series.
export function chapterList(h: WebHost, screen: OpmScreen) {
	if (Option.exists(screen.shelf.found, Array.isReadonlyArrayEmpty)) {
		return Empty(h, {symbol: STATE_SYMBOLS.search, title: noneFor('chapters', screen.query)})
	}
	// An empty section is a quiet state, as on the iPhone, not a failure; a search still finds the other series' chapters.
	if (Option.isNone(screen.shelf.found) && screen.empty) return Empty(h, {symbol: CHAPTERS.symbol, title: NO_CHAPTERS})
	return h.lazy(shelfTiles, screen.shelf, screen.row, screen.section, screen.failedArt)
}
