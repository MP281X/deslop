import {Option, Predicate, Schema} from 'effect'

export function inputValue(payload: unknown) {
	if (Predicate.hasProperty(payload, 'value') && Predicate.isString(payload.value)) return Option.some(payload.value)
	return Option.none<string>()
}

// A row's state in a word or two beside its name, in the colour and glyph both platforms draw it with; the whole reason stays on its page and in its accessible label.
export class Flag extends Schema.Class<Flag, {readonly brand: unique symbol}>('gateway/Flag')({
	label: Schema.String,
	state: Schema.Literals(['error', 'progress', 'warning'])
}) {
	static error(label: string) {
		return Flag.make({label, state: 'error'})
	}

	static warning(label: string) {
		return Flag.make({label, state: 'warning'})
	}

	static progress(label: string) {
		return Flag.make({label, state: 'progress'})
	}
}
