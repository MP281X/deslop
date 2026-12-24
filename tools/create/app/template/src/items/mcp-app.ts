import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

export const ITEMS: AppUri = 'ui://template-app/items'

export const itemsView = layerMcpView({name: 'Items', tool: 'list_items', uri: ITEMS})
