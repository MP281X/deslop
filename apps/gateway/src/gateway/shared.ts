import {Option, Predicate, Schema} from 'effect'

export function inputValue(payload: unknown) {
	if (Predicate.hasProperty(payload, 'value') && Predicate.isString(payload.value)) return Option.some(payload.value)
	return Option.none<string>()
}

// A row's state in a word or two beside its name, in the colour and glyph both platforms draw it with; the whole reason stays on its page and in its accessible label.
export class Flag extends Schema.Class<Flag, {readonly brand: unique symbol}>('gateway/Flag')({
	label: Schema.String,
	symbol: Schema.Option(Schema.Literals(['exclamationmark.triangle', 'xmark.octagon'])),
	tone: Schema.Literals(['error', 'quiet', 'warning'])
}) {
	static error(label: string) {
		return Flag.make({label, symbol: Option.some('xmark.octagon'), tone: 'error'})
	}

	static warning(label: string) {
		return Flag.make({label, symbol: Option.some('exclamationmark.triangle'), tone: 'warning'})
	}

	static quiet(label: string) {
		return Flag.make({label, symbol: Option.none(), tone: 'quiet'})
	}
}
