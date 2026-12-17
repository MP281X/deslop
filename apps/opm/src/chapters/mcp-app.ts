import {Array} from 'effect'

import type {WebHost} from '@deslop/components/web/page'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import {chapterTable} from '#library/web.ts'
import type {ChapterTableOptions} from '#library/web.ts'

export const LATEST: AppUri = 'ui://opm/latest'

// Each series' newest chapter and where to pick up, as the library's own chapter list draws them.
export function latestView(h: WebHost, shelves: readonly ChapterTableOptions[]) {
	return Array.map(shelves, shelf => chapterTable(h, shelf))
}

export const latestResource = layerMcpView({name: 'Latest chapters', tool: 'latest_chapters', uri: LATEST})
