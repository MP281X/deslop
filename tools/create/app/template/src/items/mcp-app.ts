import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

export const ITEMS: AppUri = 'ui://template-app/items'

// The view is the page's item list without its chrome.
export const itemResource = layerMcpView({name: 'Items', tool: 'list_items', uri: ITEMS})
