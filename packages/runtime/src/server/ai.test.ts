import {assert, it} from '@effect/vitest'

import {Array, Option} from 'effect'

import {AiError} from 'effect/ai'

import {AiUnavailableError, aiFailure} from './ai.ts'

// Each status reaches the app as its own kind of error.
function refused(status: number, body: string) {
	return aiFailure(
		AiError.AiError.make({
			method: 'generateObject',
			module: 'Anthropic',
			reason: AiError.reasonFromHttpStatus({description: 'Provider refused the request.', http: {body}, status})
		})
	)
}

it('shows the Gateway’s own instruction and never what a provider says', () => {
	const statuses = [400, 401, 402, 403, 429, 502]
	assert.deepStrictEqual(
		Array.map(statuses, status => refused(status, '{"error":{"message":"Save an API key in Gateway."}}')),
		Array.map(statuses, () => Option.some('Save an API key in Gateway.'))
	)
	assert.deepStrictEqual(
		Array.map([402, 429, 529], status =>
			refused(status, '{"error":{"message":"Your credit is low.","type":"billing"}}')
		),
		[Option.none(), Option.none(), Option.none()]
	)
	assert.deepStrictEqual(
		refused(401, '{"error":{"message":"invalid x-api-key","type":"authentication_error"}}'),
		Option.some('Check your Anthropic key in Gateway.')
	)
	assert.deepStrictEqual(
		aiFailure(AiUnavailableError.make({message: 'AI processing is unavailable.'})),
		Option.some('AI processing is unavailable.')
	)
})
