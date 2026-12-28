import {f64} from './math.ts'
import type {Quat, Vec} from './vector.ts'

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

	vec(value: Vec) {
		value.put(this.num(value.x), this.num(value.y), this.num(value.z))
	}

	quat(value: Quat) {
		value.put(this.num(value.x), this.num(value.y), this.num(value.z), this.num(value.w))
	}
}
