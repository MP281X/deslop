import {assert, it} from '@effect/vitest'

import {Option} from 'effect'

import {AiError} from 'effect/ai'

import {AiUnavailableError, aiFailure} from './ai.ts'

function providerFailure(body: string) {
	return AiError.AiError.make({
		method: 'generateObject',
		module: 'Anthropic',
		reason: AiError.UnknownError.make({description: 'Provider refused the request.', http: {body}})
	})
}

it('shows the Gateway’s instruction, or the typed provider or configuration issue', () => {
	assert.deepStrictEqual(
		aiFailure(providerFailure('{"error":{"message":"Save an API key in Gateway."}}')),
		Option.some('Save an API key in Gateway.')
	)
	assert.deepStrictEqual(aiFailure(providerFailure('{"error":{}}')), Option.some('Provider refused the request.'))
	assert.deepStrictEqual(
		aiFailure(AiUnavailableError.make({cause: Option.none(), message: 'AI processing is unavailable.'})),
		Option.some('AI processing is unavailable.')
	)
})
