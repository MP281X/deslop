import {assert, it} from '@effect/vitest'

import {Option, Result} from 'effect'

import {EntrySheet, entryContent, entryOutcome, entryWords} from './screen.ts'

const add = {period: '7d' as const, sheet: Option.none<EntrySheet>()}
const replace = {period: '7d' as const, sheet: Option.some(EntrySheet.cases.Replace.make({provider: 'openai'}))}

// What an entry does, as the action's name, or why it is refused.
function outcome(open: Parameters<typeof entryOutcome>[0], value: string) {
	return Result.match(entryOutcome(open, value), {onFailure: error => error, onSuccess: action => action._tag})
}

it('the inline field takes a key or a server address', () => {
	assert.strictEqual(outcome(add, 'sk-ant-abc123'), 'SaveKey')
	assert.strictEqual(outcome(add, 'https://mcp.example.com/mcp'), 'AddServer')
	assert.isTrue(Result.isFailure(entryOutcome(add, 'not a key')))
})

it('a key’s Replace takes that provider’s key alone, so no other save leaves the refused key in place', () => {
	assert.strictEqual(outcome(replace, 'sk-proj-abc123'), 'SaveKey')
	assert.strictEqual(outcome(replace, 'sk-ant-abc123'), 'Paste an OpenAI key (sk-).')
	assert.strictEqual(outcome(replace, 'https://mcp.example.com/mcp'), 'Paste an OpenAI key (sk-).')
})

it('a key stays masked, refused or not, and an address shows so it can be corrected', () => {
	const inline = Option.none<EntrySheet>()
	assert.strictEqual(entryContent(add.sheet, ''), 'key')
	assert.strictEqual(entryContent(add.sheet, 'sk-ant-dummy'), 'key')
	assert.strictEqual(entryContent(add.sheet, 'not a key'), 'key')
	assert.strictEqual(entryContent(add.sheet, 'sk-dummy.with:odd/marks'), 'key')
	assert.strictEqual(entryContent(add.sheet, 'https://mcp.example.com/mcp'), 'url')
	assert.strictEqual(entryContent(inline, 'mcp.example.com/mcp'), 'url')
	assert.strictEqual(entryContent(replace.sheet, 'https://mcp.example.com/mcp'), 'key')
})

it('the native editor keeps its keyboard and accepts only its own entry type', () => {
	const key = {...add, sheet: Option.some(EntrySheet.cases.Key.make({}))}
	const server = {...add, sheet: Option.some(EntrySheet.cases.Server.make({}))}
	assert.strictEqual(entryContent(key.sheet, 'https:'), 'key')
	assert.strictEqual(entryContent(server.sheet, ''), 'url')
	assert.strictEqual(outcome(server, 'https://example.com/mcp'), 'AddServer')
	assert.strictEqual(outcome(key, 'sk-test'), 'SaveKey')
	assert.isTrue(Result.isFailure(entryOutcome(key, 'https://example.com/mcp')))
	assert.isTrue(Result.isFailure(entryOutcome(server, 'sk-test')))
	assert.strictEqual(outcome(server, 'not-a-url'), 'Enter an HTTPS MCP server URL.')
})

it('names the field and the action for the provider being replaced', () => {
	const words = entryWords(EntrySheet.cases.Replace.make({provider: 'openai'}))
	assert.strictEqual(words.title, 'Replace OpenAI key')
	assert.strictEqual(words.field, 'New OpenAI key')
	assert.strictEqual(words.submit, 'Replace')
})
