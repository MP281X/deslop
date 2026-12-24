import {assert, it} from '@effect/vitest'

import {Array, Option} from 'effect'

import {AiError} from 'effect/ai'

import {AiUnavailableError, aiFailure} from './ai.ts'

function providerFailure(body: string) {
	return AiError.AiError.make({
		method: 'generateObject',
		module: 'Anthropic',
		reason: AiError.UnknownError.make({description: 'Provider refused the request.', http: {body}})
	})
}

it('shows the Gateway’s own instruction and never what a provider says', () => {
	assert.deepStrictEqual(
		aiFailure(providerFailure('{"error":{"message":"Save an API key in Gateway."}}')),
		Option.some('Save an API key in Gateway.')
	)
	assert.deepStrictEqual(
		Array.map(['{"error":{}}', '{"error":{"message":"Your credit is low.","type":"billing_error"}}'], body =>
			aiFailure(providerFailure(body))
		),
		[Option.none(), Option.none()]
	)
	assert.deepStrictEqual(
		aiFailure(AiUnavailableError.make({message: 'AI processing is unavailable.'})),
		Option.some('AI processing is unavailable.')
	)
})
