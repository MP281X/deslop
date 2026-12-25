import {Schema} from 'effect'

// A reporting label, never a caller identity.
export const AI_APP_HEADER = 'x-deslop-app'
// The calling app's own name, as its package names it, so a new app is counted without being listed.
export type AiApp = typeof AiApp.Type
export const AiApp = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,39}$/u))

// The Claude models the apps ask for.
export type ClaudeModel = typeof ClaudeModel.Type
export const ClaudeModel = Schema.Literal('claude-haiku-5-5')
