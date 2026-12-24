import {Array, Schema, String, pipe} from 'effect'

// A hyphen between two numbers of one version, as Claude writes 5.5 as `5-5`.
const VERSION_HYPHEN = /(?<=(?:^|-)\d{1,2}(?:\.\d+)*)-(?=\d{1,2}(?:\.\d+)*(?:-|$))/gu
// A snapshot's date, as `-20251001` ends an id.
export const SNAPSHOT_DATE = /-\d{8}$/u

// A reporting label, never a caller identity.
export const AI_APP_HEADER = 'x-deslop-app'
// The calling app's own name, as its package names it, so a new app is counted without being listed.
export type AiApp = typeof AiApp.Type
export const AiApp = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,39}$/u))

// The Claude models the apps ask for.
export type ClaudeModel = typeof ClaudeModel.Type
export const ClaudeModel = Schema.Literal('claude-haiku-5-5')

// What each costs to read, in USD per million tokens, `long` for a prompt past 100,000 tokens; its other rates follow from this one (platform.claude.com/docs/en/about-claude/pricing). A model without its price does not compile.
export const CLAUDE_INPUT_USD: Record<ClaudeModel, {readonly base: number; readonly long: number}> = {
	'claude-haiku-5-5': {base: 0.1, long: 0.5}
}

export type AiModelId = typeof AiModelId.Type
export const AiModelId = pipe(Schema.String, Schema.brand('AiModelId'))

// A model as people name it, from the id a provider reports, so no view shows an id: `anthropic/claude-haiku-5-5-20261001` reads Claude Haiku 5.5, `gemini-3.5-flash-lite` Gemini 3.5 Flash Lite.
export function aiModelName(id: AiModelId) {
	return pipe(
		String.split(String.toLowerCase(id), '/'),
		Array.lastNonEmpty,
		String.replace(SNAPSHOT_DATE, ''),
		String.replaceAll(VERSION_HYPHEN, '.'),
		String.split('-'),
		Array.filter(String.isNonEmpty),
		Array.map(String.capitalize),
		Array.join(' ')
	)
}
