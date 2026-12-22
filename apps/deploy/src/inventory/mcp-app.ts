import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

export const APPS: AppUri = 'ui://deploy/apps'

export const appsResource = layerMcpView({name: 'Deploy apps', tool: 'list_apps', uri: APPS})
