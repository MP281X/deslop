import {assert, it} from '@effect/vitest'

import {Array, Option} from 'effect'

import {refusalOf} from './refusals.ts'

function claude(type: string, message: string, more = '') {
	return `{"type":"error","error":{"type":"${type}","message":"${message}"${more}}}`
}
function gemini(code: number, status: string, message: string, more = '') {
	return `{"error":{"code":${code},"status":"${status}","message":"${message}"${more}}}`
}

// Each as its provider documents it, or as people quoted it.
const ANSWERS = [
	// platform.claude.com/docs/en/api/errors and /rate-limits
	[402, claude('billing_error', 'There’s an issue with your billing.'), 402],
	[400, claude('invalid_request_error', 'You have reached your specified API usage limits. You will regain'), 402],
	[400, claude('invalid_request_error', 'You have reached your specified workspace API usage limits.'), 402],
	[
		429,
		claude('rate_limit_error', 'You will regain access', ',"details":{"error_code":"enforced_spend_limit_reached"}'),
		402
	],
	// github.com/anthropics/anthropic-sdk-typescript/issues/618
	[400, claude('invalid_request_error', 'Your credit balance is too low to access the Anthropic API.'), 402],
	// opencode.ai/docs/console/billing and /budgets, then the envelope its Gemini clients get
	[402, claude('server_error', 'Upstream request failed: Insufficient account funds'), 402],
	[429, claude('server_error', 'Upstream request failed: Policy budget exceeded'), 402],
	[
		429,
		gemini(
			429,
			'RESOURCE_EXHAUSTED',
			'A budget policy has been reached.',
			',"details":[{"reason":"BudgetLimitError"}]'
		),
		402
	],
	// What each answers to a made-up key
	[401, claude('authentication_error', 'invalid x-api-key'), 401],
	[401, gemini(401, 'UNAUTHENTICATED', 'Invalid credential'), 401],
	// About the call, never the key
	[400, claude('invalid_request_error', 'messages.0: Your credit balance is too low'), undefined],
	[403, claude('permission_error', 'Not allowed to use this model.'), undefined],
	[404, claude('not_found_error', 'model: claude-none'), undefined],
	[429, claude('rate_limit_error', 'Too many requests', ',"details":null'), undefined],
	[429, gemini(429, 'RESOURCE_EXHAUSTED', 'Slow down', ',"details":[]'), undefined],
	[529, claude('overloaded_error', 'Overloaded'), undefined],
	[502, '<html>Bad gateway</html>', undefined]
] as const

it('reads every way a provider says its money is used up, and holds nothing else against the key', () => {
	assert.deepStrictEqual(
		Array.map(ANSWERS, answer => Option.getOrUndefined(refusalOf(answer[0], answer[1]))),
		Array.map(ANSWERS, answer => answer[2])
	)
})
