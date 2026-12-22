import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

export const LATEST: AppUri = 'ui://opm/latest'

export const latestResource = layerMcpView({
	name: 'Latest chapters',
	// Where the readers' covers load from; the chat blocks a picture from anywhere else.
	resourceDomains: [
		'https://cdn.imgchest.com',
		'https://files.catbox.moe',
		'https://i.imgur.com',
		'https://mangaberri.com',
		'https://opm-images.anwinsharon.com'
	],
	tool: 'latest_chapters',
	uri: LATEST
})
