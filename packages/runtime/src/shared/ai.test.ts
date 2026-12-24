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

					'gemini-3.5-flash-lite'
				],
				id => aiModelName(AiModelId.make(id))
			),
			[
				'Claude Haiku 5.5',
				'Claude Opus 4.1',

				'Gemini 3.5 Flash Lite'
			]
		)
	})
})
