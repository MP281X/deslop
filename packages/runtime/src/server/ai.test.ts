import {assert, it} from '@effect/vitest'

import {Array, Option} from 'effect'

import {AiError} from 'effect/ai'

import {AiUnavailableError, aiFailure, isAccountFailure} from './ai.ts'

// Each status reaches the app as its own kind of error.
function refused(status: number, body: string) {
	return AiError.AiError.make({
		method: 'generateObject',
		module: 'Anthropic',
		reason: AiError.reasonFromHttpStatus({
			description: 'Provider refused the request.',
			http: {body, response: {headers: {}, status}},
			status
		})
	})
}

it('tells an account to see to from an outage and from what the key may not ask', () => {
	assert.deepStrictEqual(
		Array.map([400, 401, 402, 403, 429, 502, 529], status => isAccountFailure(refused(status, '{}'))),
		[false, true, true, false, false, false, false]
	)
	assert.isTrue(isAccountFailure(AiUnavailableError.make({message: 'AI processing is unavailable.'})))
})

it('shows the Gateway’s own instruction and never what a provider says', () => {
	const statuses = [400, 401, 402, 403, 429, 502]
	assert.deepStrictEqual(
		Array.map(statuses, status => aiFailure(refused(status, '{"error":{"message":"Save an API key in Gateway."}}'))),
		Array.map(statuses, () => Option.some('Save an API key in Gateway.'))
	)
	assert.deepStrictEqual(
		Array.map([400, 403, 429, 529], status =>
			aiFailure(refused(status, '{"error":{"message":"No such model.","type":"not_found_error"}}'))
		),
		Array.makeBy(4, () => Option.none())
	)
	assert.deepStrictEqual(
		aiFailure(AiUnavailableError.make({message: 'AI processing is unavailable.'})),
		Option.some('AI processing is unavailable.')
	)
})
