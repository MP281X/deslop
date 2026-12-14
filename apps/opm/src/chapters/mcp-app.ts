import {Array, HashMap, Option, pipe} from 'effect'
import type {DateTime} from 'effect'

import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {list} from '@deslop/components/web/split'
import {caption} from '@deslop/components/web/styles'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import {SERIES_NAMES} from './contract.ts'
import type {ChapterEntry, ChapterKey, ProgressPoint} from './contract.ts'

import {indexLibrary, libraryRows, listedSeries, resumeOf} from '#library/screen.ts'

export const LATEST: AppUri = 'ui://opm/latest'

// Series, chapter and state keep one line at both reply widths: the series in a fixed column, the state trailing.
const STYLE = `
#out .opm-latest .design-row-content{flex-wrap:nowrap}
#out .opm-latest .design-row-title{flex:1 1 auto}
#out .opm-series-name{flex:none;width:88px;color:var(--ink3)}
#out .opm-reached{color:var(--ink)}
`

// Each series' newest chapter and the one to pick up, as the web app shows them: the page reached in ink, else the day in grey. No covers or links, since the page loads nothing remote.
export function latestView(
	h: WebHost,
	catalogue: {
		readonly entries: readonly ChapterEntry[]
		readonly now: DateTime.Utc
		readonly positions: HashMap.HashMap<ChapterKey, ProgressPoint>
	}
) {
	const library = indexLibrary(catalogue.entries)
	const selection = {canMark: false, places: HashMap.empty(), positions: catalogue.positions}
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
				Row.Root(h, {key: chapter.data.id}).children(
					Row.Content(h).children(
						h.span.class('opm-series-name').children(SERIES_NAMES[series]),
						Row.Title(h, {text: chapter.data.title}),
						Option.match(Option.fromUndefinedOr(chapter.progress), {
							onNone: () => Row.Value(h, {text: chapter.date, tone: 'secondary'}),
							onSome: progress => Row.Value(h, {text: progress.line}).class('opm-reached')
						})
					)
				)
			)
		)
	)
	return list(h, {
		key: 'latest',
		rows: Array.isReadonlyArrayNonEmpty(rows)
			? h.div.class('opm-latest').attr('role', 'list').children(rows)
			: h.p.style(caption).children('No chapters yet')
	})
}

// The page T3 shows beside latest_chapters: where each series stands.
export const latestResource = layerMcpView({
	name: 'Latest chapters',
	read: 'recent_chapters',
	style: STYLE,
	tool: 'latest_chapters',
	uri: LATEST
})
