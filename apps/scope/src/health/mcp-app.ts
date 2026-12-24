import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

export const APPS: AppUri = 'ui://scope/apps'

export const healthViews = layerMcpView({name: 'Apps', tool: 'check_apps', uri: APPS})
