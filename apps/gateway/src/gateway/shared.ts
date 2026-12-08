import {Option, Predicate} from 'effect'

// What the one field takes: a provider's key or an MCP server's address, pasted in.
export const ADD_LABEL = 'MCP server URL or provider key'
export const ADD_PLACEHOLDER = 'Key or server URL'

export function inputValue(payload: unknown) {
	if (Predicate.hasProperty(payload, 'value') && Predicate.isString(payload.value)) return Option.some(payload.value)
	return Option.none<string>()
}
