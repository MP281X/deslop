import {Array, HashMap, Predicate, pipe} from 'effect'
import type {DateTime} from 'effect'

import {Icon} from '@deslop/components/web'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {list} from '@deslop/components/web/split'
import {caption} from '@deslop/components/web/styles'
import {thumbnail} from '@deslop/components/web/tile'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import {SERIES_NAMES} from './contract.ts'
import type {ChapterEntry, ChapterKey, ProgressPoint} from './contract.ts'

import type {ChapterRow} from '#library/screen.ts'
import {SERIES_GLYPHS, indexLibrary, libraryRows, listedSeries, resumeOf} from '#library/screen.ts'
import {chapterCells} from '#library/web.ts'

export const LATEST: AppUri = 'ui://opm/latest'

// After each mark, read the shelf again. The next chapter to pick up may have changed.
const SCRIPT = `
out.addEventListener('click', event => {
  const button = event.target.closest('button[data-series]')
  if (!button || button.disabled) return
  const {number, read, series} = button.dataset
  write(app.call('mark_chapter', {number: Number(number), read: read === 'true', series}), '[data-series="' + series + '"][data-number="' + number + '"]')
})
`

function markButton(h: WebHost, chapter: ChapterRow) {
	if (Predicate.isUndefined(chapter.mark)) return undefined
	return Row.Action(h, {disabled: chapter.mark.disabled})
		.attrs({
			'aria-label': `${chapter.mark.label}, ${SERIES_NAMES[chapter.series]} ${chapter.data.title}`,
			'data-number': chapter.number,
			'data-read': chapter.state === 'read' ? 'false' : 'true',
			'data-series': chapter.series
		})
		.children(chapter.mark.label)
}

// Keep a place for the mark action beside the chapter at both reply widths.
const STYLE = `
#out .opm-chapter{min-height:44px}
#out .opm-chapter>.split-button{width:104px;margin:0}
#out .opm-chapter>.design-row-content{grid-template-columns:24px minmax(0,1fr) 80px minmax(64px,.8fr) 96px}
#out .opm-chapter .opm-cover{width:24px;height:34px}
@container view (width >= 640px){
#out .opm-chapter .design-row-labels{flex-direction:row;align-items:baseline;gap:8px}
#out .opm-chapter .design-row-line{font-size:13px;line-height:20px}
}
@container view (width < 560px){
#out .opm-chapter>.design-row-content{grid-template-areas:'cover name state' 'cover name value' 'cover bar bar';grid-template-columns:24px minmax(0,1fr) auto;gap:0 8px;padding-block:4px}
#out .opm-chapter .design-row-status{justify-self:end}
#out .opm-chapter .design-row-value{font-size:12px}
#out .opm-chapter .design-row-title{white-space:normal}
}
`

// Each series' newest chapter and the one to pick up, as the web list draws them: cover, state, reading bar, and the page reached in blue or the day in grey.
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
	const rows = Array.flatMap(listedSeries(shelves), series =>
		pipe(
			[Array.head(shelves[series]), resumeOf(shelves[series])],
			Array.getSomes,
			Array.dedupeWith((left, right) => left.data.id === right.data.id),
			Array.map(chapter =>
				Row.Root(h, {key: chapter.data.id})
					.class('opm-chapter')
					.attr('data-state', chapter.state)
					.children(
						Row.Content(h).children(
							Predicate.isUndefined(chapter.cover)
								? h.span
										.class('opm-cover')
										.attrs({'aria-hidden': 'true', 'data-missing': ''})
										.children(Icon(h, SERIES_GLYPHS[chapter.series], 14))
								: thumbnail(h, chapter.cover, {height: 34, width: 24}).class('opm-cover'),
							chapterCells(h, chapter, SERIES_NAMES[series])
						),
						markButton(h, chapter)
					)
			)
		)
	)
	return list(h, {
		key: 'latest',
		rows: Array.isReadonlyArrayNonEmpty(rows)
			? h.div.attrs({'data-opm': '', role: 'list'}).children(rows)
			: h.p.style(caption).children('No chapters yet')
	})
}

// The page T3 shows beside latest_chapters: where each series stands.
export const latestResource = layerMcpView({
	name: 'Latest chapters',
	read: 'recent_chapters',
	// Covers are each chapter's first page, served by the hosts its sources publish to.
	resourceDomains: [
		'https://cdn.imgchest.com',
		'https://files.catbox.moe',
		'https://i.imgur.com',
		'https://mangaberri.com',
		'https://opm-images.anwinsharon.com'
	],
	script: SCRIPT,
	style: STYLE,
	tool: 'latest_chapters',
	uri: LATEST
})
