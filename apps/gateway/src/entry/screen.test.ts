import {assert, it} from '@effect/vitest'

import {Result} from 'effect'

import {EntrySheet, entryContent, entryOutcome} from './screen.ts'

const add = {period: '7d' as const, sheet: EntrySheet.cases.Key.make({})}
const replace = {period: '7d' as const, sheet: EntrySheet.cases.Replace.make({provider: 'openai'})}

// What an entry does, as the action's name, or why it is refused.
function outcome(open: Parameters<typeof entryOutcome>[0], value: string) {
	return Result.match(entryOutcome(open, value), {onFailure: error => error, onSuccess: action => action._tag})
}

it('a key’s Replace takes that provider’s key alone, so no other save leaves the refused key in place', () => {
	assert.strictEqual(outcome(replace, 'sk-proj-abc123'), 'SaveKey')
	assert.strictEqual(outcome(replace, 'sk-ant-abc123'), 'Paste an OpenAI key (sk-).')
	assert.strictEqual(outcome(replace, 'https://mcp.example.com/mcp'), 'Paste an OpenAI key (sk-).')
})

it('the sheet fixes the keyboard and accepts only its own entry type', () => {
	const server = {...add, sheet: EntrySheet.cases.Server.make({})}
	assert.strictEqual(entryContent(add.sheet), 'key')
	assert.strictEqual(entryContent(replace.sheet), 'key')
	assert.strictEqual(entryContent(server.sheet), 'url')
	assert.strictEqual(outcome(server, 'https://example.com/mcp'), 'AddServer')
	assert.strictEqual(outcome(add, 'sk-test'), 'SaveKey')
	assert.isTrue(Result.isFailure(entryOutcome(add, 'https://example.com/mcp')))
	assert.isTrue(Result.isFailure(entryOutcome(server, 'sk-test')))
	assert.isTrue(Result.isFailure(entryOutcome(server, 'http://example.com/mcp')))
})
