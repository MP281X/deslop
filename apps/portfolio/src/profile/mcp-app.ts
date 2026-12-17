import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

export const PROFILE: AppUri = 'ui://portfolio/profile'

export const profileResource = layerMcpView({
	fragment: 'profile_view',
	name: 'Profile',
	tool: 'show_profile',
	uri: PROFILE
})
