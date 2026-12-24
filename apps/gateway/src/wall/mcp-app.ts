import {Layer} from 'effect'

import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

export const KEYS: AppUri = 'ui://gateway/ai-keys'
export const USE: AppUri = 'ui://gateway/ai-use'

export const gatewayViews = Layer.merge(
	layerMcpView({name: 'AI keys', tool: 'list_ai_keys', uri: KEYS}),
	layerMcpView({name: 'AI use', tool: 'read_ai_use', uri: USE})
)
