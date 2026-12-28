// The same file yields typed views on server, phone and worker. Each section
// starts with a byte count and padding, then its data on an eight-byte boundary.
import {String} from 'effect'

import {atNum, forRange} from './math.ts'

export class Parcel {
	private cursor = 0
	private readonly data: DataView<ArrayBuffer>
	constructor(buffer: ArrayBuffer) {
		this.data = new DataView(buffer)
	}
	bytes() {
		const size = this.data.getUint32(this.cursor, true)
		const start = this.cursor + 8
		this.cursor = start + Math.ceil(size / 8) * 8
		return new Uint8Array(this.data.buffer, start, size)
	}
	words() {
		const row = this.bytes()
		return new Uint32Array(row.buffer, row.byteOffset, row.byteLength / 4)
	}
	floats() {
		const row = this.bytes()
		return new Float32Array(row.buffer, row.byteOffset, row.byteLength / 4)
	}
	// Like components of the same matrix tend to repeat, particularly in
	// rows of posts and paving. The town file groups each component together.
	floatsByColumn(width: number) {
		const words = this.words()
		const n = words.length / width
		const table = new Uint32Array(words.length)
		forRange(0, width, k => {
			forRange(0, n, i => {
				table[width * i + k] = atNum(words, k * n + i)
			})
		})
		return new Float32Array(table.buffer)
	}

	doubles() {
		const row = this.bytes()
		return new Float64Array(row.buffer, row.byteOffset, row.byteLength / 8)
	}
	names() {
		return String.split(new TextDecoder().decode(this.bytes()), '\n')
	}
}
