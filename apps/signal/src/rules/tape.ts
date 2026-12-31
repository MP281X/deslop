import {Predicate} from 'effect'

import {f64} from './math.ts'

export type Kept = {readonly keep: (tape: Tape) => void}

// A checkpoint as plain numbers. What keeps itself names each value once, for writing and for reading back alike.
export class Tape {
	readonly loads: boolean
	private cursor = 0
	private readonly page: Float64Array

	constructor(page: Float64Array, way: {readonly loads: boolean}) {
		this.loads = way.loads
		this.page = page
	}

	get length() {
		return this.cursor
	}

	seek(cursor: number) {
		this.cursor = cursor
	}

	num(value: number) {
		const at = this.cursor
		this.cursor = 1 + at
		if (this.loads) return f64(this.page, at)
		this.page[at] = value
		return value
	}

	flag(options: {readonly on: boolean}) {
		return this.num(options.on ? 1 : 0) === 1
	}

	nums(values: Float64Array) {
		const from = this.cursor
		this.cursor = from + values.length
		if (this.loads) values.set(this.page.subarray(from, this.cursor))
		else if (this.cursor <= this.page.length) this.page.set(values, from)
	}

	// Numbers, flags and what keeps itself, each by its name. Private fields cannot be named from here.
	keep<Name extends string>(one: Record<Name, boolean | number | Kept>, ...names: readonly Name[]) {
		const into: Record<string, boolean | number | Kept> = one
		for (const name of names) {
			const value = one[name]
			if (Predicate.isNumber(value)) {
				const next = this.num(value)
				if (this.loads) into[name] = next
			} else if (Predicate.isBoolean(value)) {
				const next = this.num(value ? 1 : 0) === 1
				if (this.loads) into[name] = next
			} else {
				value.keep(this)
			}
		}
	}
}
