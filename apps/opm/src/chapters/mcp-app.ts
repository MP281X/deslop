import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

export const LATEST: AppUri = 'ui://opm/latest'

export const latestResource = layerMcpView({
	fragment: 'latest_chapters_view',
	name: 'Latest chapters',
	tool: 'latest_chapters',
	uri: LATEST
})
