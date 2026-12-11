import {assert, it} from '@effect/vitest'

import {Option, Result} from 'effect'

import {EntrySheet, entryOutcome} from './screen.ts'

const add = {period: '7d' as const, sheet: Option.some(EntrySheet.cases.Add.make({}))}
const replace = {period: '7d' as const, sheet: Option.some(EntrySheet.cases.Replace.make({provider: 'openai'}))}

// What an entry does, as the action's name, or why it is refused.
function outcome(open: Parameters<typeof entryOutcome>[0], value: string) {
	return Result.match(entryOutcome(open, value), {onFailure: error => error, onSuccess: action => action._tag})
}

it('the Add sheet takes a key or a server address', () => {
	assert.strictEqual(outcome(add, 'sk-ant-abc123'), 'SaveKey')
	assert.strictEqual(outcome(add, 'https://mcp.example.com/mcp'), 'AddServer')
	assert.isTrue(Result.isFailure(entryOutcome(add, 'not a key')))
})

it('a key’s Replace takes that provider’s key alone, so no other save leaves the refused key in place', () => {
	assert.strictEqual(outcome(replace, 'sk-proj-abc123'), 'SaveKey')
	assert.strictEqual(outcome(replace, 'sk-ant-abc123'), 'Paste an OpenAI key (sk-).')
	assert.strictEqual(outcome(replace, 'https://mcp.example.com/mcp'), 'Paste an OpenAI key (sk-).')
})
