import {assert, it} from '@effect/vitest'

import {Effect, Option} from 'effect'

import {useOf} from './usage.ts'

// What Claude answers for these tokens.
function claude(model: string, usage: string) {
	return Effect.map(useOf('anthropic', `{"model":"${model}","usage":{${usage}}}`), Option.getOrThrow)
}

it.effect(
	'prices Claude by its model, dated or not, cached and long prompts at their own rates',
	Effect.fnUntraced(function* () {
		const cached = yield* claude(
			'claude-haiku-5-5',
			'"input_tokens":10,"cache_read_input_tokens":100,"cache_creation_input_tokens":20,"output_tokens":5'
		)
		assert.deepInclude(cached, {costUncertain: true, tokens: 135, tokensUncertain: false})
		assert.closeTo(cached.costUsd, 0.000007, 1e-12)
		const long = yield* claude('claude-haiku-5-5-20261001', '"input_tokens":100001,"output_tokens":5')
		assert.closeTo(long.costUsd, 0.050013, 1e-12)
		assert.strictEqual((yield* claude('claude-haiku-5-50', '"input_tokens":1,"output_tokens":5')).costUsd, 0)
	})
)

it.effect(
	'counts an OpenCode answer only when it names who paid, and marks missing tokens as unknown',
	Effect.fnUntraced(function* () {
		const usage = '"promptTokenCount":90,"candidatesTokenCount":5,"thoughtsTokenCount":5,"cost":0.5'
		assert.isTrue(Option.isNone(yield* useOf('opencode', `{"usageMetadata":{${usage}}}`)))
		assert.isTrue(
			Option.isNone(yield* useOf('opencode', `{"usageMetadata":{${usage},"opencode":{"billing_source":""}}}`))
		)
		assert.isTrue(
			Option.isNone(yield* useOf('opencode', `{"usageMetadata":{${usage},"opencode":{"billing_source":"   "}}}`))
		)
		const paid = yield* useOf('opencode', `{"usageMetadata":{${usage},"opencode":{"billing_source":"balance"}}}`)
		assert.deepInclude(Option.getOrThrow(paid), {
			costUncertain: false,
			costUsd: 0.5,
			tokens: 100,
			tokensUncertain: false
		})
		const explicitZero = yield* useOf(
			'opencode',
			'{"usageMetadata":{"promptTokenCount":0,"candidatesTokenCount":0,"cost":0.5,"opencode":{"billing_source":"balance"}}}'
		)
		assert.deepInclude(Option.getOrThrow(explicitZero), {
			costUncertain: false,
			costUsd: 0.5,
			tokens: 0,
			tokensUncertain: false
		})
		const missingTokens = yield* useOf(
			'opencode',
			'{"usageMetadata":{"cost":0.5,"opencode":{"billing_source":"balance"}}}'
		)
		assert.deepInclude(Option.getOrThrow(missingTokens), {
			costUncertain: false,
			costUsd: 0.5,
			tokens: 0,
			tokensUncertain: true
		})
		const partialTokens = yield* useOf(
			'opencode',
			'{"usageMetadata":{"candidatesTokenCount":5,"cost":0.5,"opencode":{"billing_source":"balance"}}}'
		)
		assert.deepInclude(Option.getOrThrow(partialTokens), {
			costUncertain: false,
			costUsd: 0.5,
			tokens: 5,
			tokensUncertain: true
		})
		const nullTokens = yield* useOf(
			'opencode',
			'{"usageMetadata":{"promptTokenCount":null,"cost":0.5,"opencode":{"billing_source":"balance"}}}'
		)
		assert.deepInclude(Option.getOrThrow(nullTokens), {
			costUncertain: false,
			costUsd: 0.5,
			tokens: 0,
			tokensUncertain: true
		})
	})
)
