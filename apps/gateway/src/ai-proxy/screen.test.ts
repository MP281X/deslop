import {assert, it} from '@effect/vitest'

import {Array, DateTime, Option, Result} from 'effect'

import {AiKeyEntry, AiKeyId, fixedKeyRows, keyVerdict} from './contract.ts'
import {keyLine, replaceOutcome, replaceWords} from './screen.ts'

const at = DateTime.makeUnsafe('2026-12-16T15:00:00Z')

it('always lists the three fixed providers in order, masked when saved, untested until a call uses them', () => {
	const rows = fixedKeyRows([
		AiKeyEntry.make({
			addedAt: at,
			id: AiKeyId.make('one'),
			last4: '6120',
			lastStatus: Option.none(),
			provider: 'opencode'
		}),
		AiKeyEntry.make({
			addedAt: at,
			id: AiKeyId.make('two'),
			last4: '1773',
			lastStatus: Option.some(401),
			provider: 'anthropic'
		})
	])
	assert.deepStrictEqual(
		Array.map(rows, row => [row.provider, row.name, row.masked, row.state]),
		[
			['anthropic', 'Anthropic', '•••• 1773', 'Refused'],
			['openai', 'OpenAI', '', 'Not set'],
			['opencode', 'OpenCode', '•••• 6120', 'Untested']
		]
	)
	assert.deepStrictEqual(Array.map(rows, keyLine), [
		{line: 'Refused · •••• 1773', refused: true},
		{line: 'Not set', refused: false},
		{line: 'Untested · •••• 6120', refused: false}
	])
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

it('a refusal stands until a call goes through: errors, rate limits and the public catalogue say nothing of the key', () => {
	assert.deepStrictEqual(
		Array.map([401, 403, 200, 429, 404, 500], status => Option.getOrUndefined(keyVerdict('POST', status))),
		[401, 403, 200, undefined, undefined, undefined]
	)
	assert.deepStrictEqual([keyVerdict('GET', 200), keyVerdict('GET', 401)], [Option.none(), Option.some(401)])
})
