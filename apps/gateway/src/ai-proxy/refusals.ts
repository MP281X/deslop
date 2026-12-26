import {Function, Option, Schema} from 'effect'

import {AccountRefusal} from '@deslop/runtime/shared/ai'

// How a provider says that credit or a spending limit is used up without a 402: Anthropic with a 400 for an empty balance (github.com/anthropics/anthropic-sdk-typescript/issues/618) or a limit the person set, and a 429 for its tier's cap (platform.claude.com/docs/en/api/rate-limits); OpenCode with a 429 for a budget (opencode.ai/docs/console/budgets), named in Google's envelope.
const UsedUp = Schema.fromJsonString(
	Schema.Struct({
		error: Schema.Union([
			Schema.Struct({
				message: Schema.String.check(
					Schema.isPattern(
						/^Your credit balance is too low|^You have reached your specified (?:workspace )?API usage limits|^(?:Upstream request failed: )?(?:Account|Policy) budget exceeded/u
					)
				)
			}),
			Schema.Struct({details: Schema.Struct({error_code: Schema.Literal('enforced_spend_limit_reached')})}),
			Schema.Struct({details: Schema.NonEmptyArray(Schema.Struct({reason: Schema.Literal('BudgetLimitError')}))})
		])
	})
)

// What a provider's refusal says of the account, none when it is about the call: a rate limit, an outage, a wrong model, a bad request, or a 403 for what the key may not ask.
export function refusalOf(status: number, answer: string) {
	if (Schema.is(AccountRefusal)(status)) return Option.some(status)
	return Option.map(Schema.decodeOption(UsedUp)(answer), Function.constant<AccountRefusal>(402))
}
