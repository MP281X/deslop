import {Array, HashMap, Predicate, String, pipe} from 'effect'
import type {DateTime} from 'effect'

import type {WebHost} from '@deslop/components/web/page'
import {list, section} from '@deslop/components/web/split'
import {splitCaption} from '@deslop/components/web/styles/split'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import {SERIES_NAMES} from './contract.ts'
import type {ChapterEntry, ChapterKey, ProgressPoint} from './contract.ts'

import {indexLibrary, libraryRows, shelfOrder} from '#library/screen.ts'
import type {ChapterRow} from '#library/screen.ts'
import {chapterLine, markButton} from '#library/web.ts'

// The page lists this many of each series' newest chapters.
const RECENT = 12

// A mark is the user's own tap; OPM saves it against the position it read, like the reader does, and the page then reads the chapters again.
const SCRIPT = `
out.addEventListener('click', async event => {
  const button = event.target.closest('[data-series]')
  if (!button || button.disabled) return
  const {number, read, series} = button.dataset
  await write(app.call('mark_chapter', {number: Number(number), read: read === 'true', series}), '[data-series="' + series + '"][data-number="' + number + '"]')
})
`

export const LATEST: AppUri = 'ui://opm/latest'

function markOf(h: WebHost, chapter: ChapterRow) {
	if (Predicate.isUndefined(chapter.mark)) return undefined
	return markButton(h, chapter, chapter.mark)
		.attrs({
			'data-number': chapter.number,
			'data-read': String.startsWith(chapter.mark.id, 'read:') ? 'true' : 'false',
			'data-series': chapter.series
		})
		.children(`Mark ${String.toLowerCase(chapter.mark.label)}`)
}

// Each series' newest chapters as the web app's shelf lists them, new ones first, with no covers or links, since the page loads nothing remote.
export function latestView(
	h: WebHost,
	catalogue: {
		readonly entries: readonly ChapterEntry[]
		readonly now: DateTime.Utc
		readonly positions: HashMap.HashMap<ChapterKey, ProgressPoint>
	}
) {
	const library = indexLibrary(catalogue.entries)
	const selection = {canMark: true, places: HashMap.empty(), positions: catalogue.positions}
	const shelves = {
		manga: libraryRows(library, 'manga', catalogue.now, selection),
		webcomic: libraryRows(library, 'webcomic', catalogue.now, selection)
	}
	const order = shelfOrder(shelves)
	return list(h, {
		key: 'latest',
		rows: Array.isReadonlyArrayNonEmpty(order)
			? Array.map(order, series =>
					section(
						h,
						series,
						SERIES_NAMES[series],
						pipe(
							shelves[series],
							Array.take(RECENT),
							Array.map(chapter => chapterLine(h, chapter, markOf(h, chapter)))
						)
					)
				)
			: h.p.class('split-caption').style(splitCaption).children('No chapters yet')
	})
}

// The page T3 shows beside latest_chapters: the web app's chapter rows, marked read or unread with one tap.
export const latestResource = layerMcpView({
	name: 'Latest chapters',
	read: 'recent_chapters',
	script: SCRIPT,
	tool: 'latest_chapters',
	uri: LATEST
})
