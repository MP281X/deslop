import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

export const KEYS: AppUri = 'ui://gateway/ai-keys'

// The person's three provider keys in T3, as the AI keys page lists them.
export const keysResource = layerMcpView({name: 'AI keys', tool: 'list_ai_keys', uri: KEYS})
