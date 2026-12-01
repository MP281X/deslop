import {Option, String, pipe} from 'effect'

import type {JsonBody} from './contract.ts'

export function openAiEndpoint(rest: string) {
	return pipe(
		rest,
		String.match(/^openai\/v1\/(responses|chat\/completions)(?:\?.*)?$/u),
		Option.flatMap(match => Option.fromUndefinedOr(match[1]))
	)
}

// Chat Completions streams report usage only when asked, and without it the call's cost is never known.
export function withStreamUsage(fields: JsonBody, endpoint: Option.Option<string>): JsonBody {
	if (
		Option.contains(endpoint, 'chat/completions') &&
		fields['stream'] === true &&
		fields['stream_options'] === undefined
	) {
		return {...fields, stream_options: {include_usage: true}}
	}
	return fields
}
