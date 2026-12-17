import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

export const PEOPLE: AppUri = 'ui://gateway/people'

// The people list_people counts, as Gateway's People page lists them; only the view reads who they are.
export const peopleResource = layerMcpView({name: 'People', tool: 'list_people', uri: PEOPLE})
