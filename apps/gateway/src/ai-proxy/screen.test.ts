import {assert, it} from '@effect/vitest'

import {Option} from 'effect'

import {modelOf} from './screen.ts'

it('names a Claude model by its family and version under its logo, and any other by its id', () => {
	assert.deepEqual(modelOf('claude-haiku-5-5'), {brand: Option.some('claude'), name: 'Claude Haiku 5.5'})
	assert.deepEqual(modelOf('claude-sonnet-4-5-20250929'), {brand: Option.some('claude'), name: 'Claude Sonnet 4.5'})
	assert.deepEqual(modelOf('claude-opus-5'), {brand: Option.some('claude'), name: 'Claude Opus 5'})
	assert.deepEqual(modelOf('gpt-5.1-codex'), {brand: Option.some('openai'), name: 'gpt-5.1-codex'})
	assert.deepEqual(modelOf('kimi-k2'), {brand: Option.none(), name: 'kimi-k2'})
})
