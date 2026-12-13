import {Option, Predicate, Schema} from 'effect'

// What the one field takes: a provider's key or an MCP server's address, pasted in.
export const ADD_LABEL = 'MCP server URL or provider key'
export const ADD_PLACEHOLDER = 'Key or server URL'

export function inputValue(payload: unknown) {
	if (Predicate.hasProperty(payload, 'value') && Predicate.isString(payload.value)) return Option.some(payload.value)
	return Option.none<string>()
}

// A row's state in a word or two beside its name, in the colour and glyph both platforms draw it with; the whole reason stays on its page and in its accessible label.
export type Flag = typeof Flag.Type
const Flag = Schema.Struct({
	label: Schema.String,
	symbol: Schema.Option(Schema.Literals(['exclamationmark.triangle', 'xmark.octagon'])),
	tone: Schema.Literals(['error', 'quiet', 'warning'])
})

export function errorFlag(label: string): Flag {
	return {label, symbol: Option.some('xmark.octagon'), tone: 'error'}
}

export function warningFlag(label: string): Flag {
	return {label, symbol: Option.some('exclamationmark.triangle'), tone: 'warning'}
}

export function quietFlag(label: string): Flag {
	return {label, symbol: Option.none(), tone: 'quiet'}
}
