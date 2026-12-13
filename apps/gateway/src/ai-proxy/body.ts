import {Option, Predicate, Schema, String, pipe} from 'effect'

import {JsonBody} from './contract.ts'

// Overflowing JSON numbers were already serialized as null by the forwarding client.
export type IncomingJson = typeof IncomingJson.Type
export const IncomingJson = Schema.fromJsonString(JsonBody, {
	reviver: (_key: string, value: unknown) => {
		if (Predicate.isNumber(value) && !Schema.is(Schema.Finite)(value)) {
			// oxlint-disable-next-line unicorn/no-null -- JSON spells an overflowing number as null.
			return null
		}
		return value
	}
})

export function openAiEndpoint(rest: string) {
	return pipe(
		rest,
		String.match(/^openai\/v1\/(?<endpoint>responses|chat\/completions)(?:\?.*)?$/u),
		Option.flatMap(match => Option.fromUndefinedOr(match.groups?.['endpoint']))
	)
}

// Chat Completions streams report usage only when asked, and without it the call's cost is never known.
export function withStreamUsage(fields: JsonBody, endpoint: Option.Option<string>): JsonBody {
	if (
		Option.contains(endpoint, 'chat/completions') &&
		fields['stream'] === true &&
		Predicate.isUndefined(fields['stream_options'])
	) {
		return {...fields, stream_options: {include_usage: true}}
	}
	return fields
}
