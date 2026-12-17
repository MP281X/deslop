import {assert, it} from '@effect/vitest'

import {Array, DateTime, Option, Result} from 'effect'

import {AiKeyEntry, fixedKeyRows} from './contract.ts'
import {replaceOutcome, replaceWords} from './screen.ts'

const at = DateTime.makeUnsafe('2026-12-16T15:00:00Z')

it('always lists the three fixed providers in order, masked when saved and marked when refused', () => {
	const rows = fixedKeyRows([
		AiKeyEntry.make({addedAt: at, last4: '6120', lastStatus: Option.none(), provider: 'opencode'}),
		AiKeyEntry.make({addedAt: at, last4: '1773', lastStatus: Option.some(401), provider: 'anthropic'})
	])
	assert.deepStrictEqual(
		Array.map(rows, row => [row.provider, row.name, row.masked, row.saved, row.problem]),
		[
			['anthropic', 'Anthropic', '•••• 1773', true, Option.some('Key refused (401)')],
			['openai', 'OpenAI', 'Not set', false, Option.none()],
			['opencode', 'OpenCode', '•••• 6120', true, Option.none()]
		]
	)
})

it('accepts only a key whose prefix matches the fixed provider being replaced', () => {
	assert.isTrue(Result.isSuccess(replaceOutcome('anthropic', 'sk-ant-api03-example1234')))
	assert.isTrue(Result.isSuccess(replaceOutcome('openai', 'sk-proj-example1234')))
	assert.isTrue(Result.isSuccess(replaceOutcome('opencode', 'oc_sk_example1234')))
	assert.deepStrictEqual(
		replaceOutcome('anthropic', 'sk-proj-example1234'),
		Result.fail('Paste an Anthropic key (sk-ant-).')
	)
	assert.deepStrictEqual(replaceOutcome('openai', 'not-a-key'), Result.fail('Paste an OpenAI key (sk-).'))
	assert.strictEqual(replaceWords('opencode', {saved: true}).title, 'Replace OpenCode key')
	assert.deepStrictEqual(
		[replaceWords('opencode', {saved: false}).title, replaceWords('opencode', {saved: false}).submit],
		['Add OpenCode key', 'Add']
	)
})
