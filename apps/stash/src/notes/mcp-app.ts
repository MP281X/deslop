import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

export const NOTES_VIEW: AppUri = 'ui://stash/notes'

export const notesResource = layerMcpView({name: 'Stash notes', tool: 'search_notes', uri: NOTES_VIEW})
