import {assert, describe, it} from '@effect/vitest'

import {Array} from 'effect'

import {AiModelId, aiModelName} from './ai.ts'

describe('aiModelName', () => {
	it('names a model as people do, from the id a provider reports', () => {
		assert.deepStrictEqual(
			Array.map(
				[
					'claude-haiku-5-5',
					'anthropic/claude-opus-4-1-20250805',
					'claude-3-5-sonnet-2024-10-22',
					'gemini-3.5-flash-lite',
					'gpt-4.1-mini',
					'gpt-4o',
					'gpt-6.1-sol',
					'o4-mini',
					'deepseek-v4.1-flash',
					'gpt-4-0613',
					'GPT-4o',
					'gpt-oss-120b',
					'chatgpt-4o-latest'
				],
				id => aiModelName(AiModelId.make(id))
			),
			[
				'Claude Haiku 5.5',
				'Claude Opus 4.1',
				'Claude 3.5 Sonnet',
				'Gemini 3.5 Flash Lite',
				'GPT-4.1 Mini',
				'GPT-4o',
				'GPT-6.1 Sol',
				'o4 Mini',
				'DeepSeek V4.1 Flash',
				'GPT-4',
				'GPT-4o',
				'GPT Oss 120b',
				'ChatGPT 4o Latest'
			]
		)
	})
})
