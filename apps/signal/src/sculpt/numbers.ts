import {Number, Predicate, Schema} from 'effect'

// A list of numbers that only grows, for the hundreds of thousands a world is made of.
export class Numbers {
	length = 0
	private store = new Float64Array(65_536)

	add(...values: readonly number[]) {
		if (this.length + values.length > this.store.length) {
			const larger = new Float64Array(this.store.length * 2)
			larger.set(this.store)
			this.store = larger
		}
		this.store.set(values, this.length)
		this.length += values.length
	}

	// Takes the last ones back.
	drop(count: number) {
		this.length -= count
	}

	plain() {
		return this.store.subarray(0, this.length)
	}

	// Each of them times what `scale` says for its index, whole.
	rounded(scale: (index: number) => number) {
		return this.plain().map((value, index) => Number.round(value * scale(index), 0))
	}
}

export function toJson(value: Schema.Json) {
	// oxlint-disable-next-line effecttsgo/schema-sync -- Only the scripts that make a world use it, by hand.
	return Schema.encodeSync(Schema.fromJsonString(Schema.Unknown))(value)
}

// What the rules read of a place, to a hundredth of a millimetre.
export function placeText(place: Schema.Json) {
	// oxlint-disable-next-line effecttsgo/global-json -- Only it can round every number on its way out.
	return JSON.stringify(place, (_key, value: unknown) => (Predicate.isNumber(value) ? Number.round(value, 5) : value))
}
