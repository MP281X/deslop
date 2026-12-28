import {Schema} from 'effect'

// A reporting label, never a caller identity.
export const AI_APP_HEADER = 'x-deslop-app'
// The approved person a call is for, whose key pays or none does. Gateway believes it only from the apps on its machine; from anyone else it refuses the call.
export const AI_PERSON_HEADER = 'x-deslop-person'
// The calling app's own name, as its package names it, so a new app is counted without being listed.
export type AiApp = typeof AiApp.Type
export const AiApp = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,39}$/u))

// What Gateway answers, always in its own words, when the account behind a call must be seen to: 401 for a key its provider refuses, 402 for one not saved or whose credit or spending limit is used up. Any other failure is about the call.
export type AccountRefusal = typeof AccountRefusal.Type
export const AccountRefusal = Schema.Literals([401, 402])

// The Claude models the apps ask for.
export type ClaudeModel = typeof ClaudeModel.Type
export const ClaudeModel = Schema.Literals(['claude-haiku-5-5', 'claude-sonnet-5-6'])
