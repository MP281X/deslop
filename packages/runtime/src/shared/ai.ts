import {Schema, pipe} from 'effect'

// A reporting label, never a caller identity.
export const AI_APP_HEADER = 'x-deslop-app'
export type AiApp = typeof AiApp.Type
export const AiApp = Schema.Literals(['auth', 'deploy', 'gateway', 'opm', 'portfolio', 'scope', 'stash', 'trips'])

export type AiModelId = typeof AiModelId.Type
export const AiModelId = pipe(Schema.String, Schema.brand('AiModelId'))
