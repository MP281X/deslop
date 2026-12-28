// Numbers one after the other in a packet, written and read in the same order.
import {Number} from 'effect'

import {clamp} from './math.ts'

function whole(value: number, low: number, high: number) {
	return clamp(Number.round(value, 0), low, high)
}

// Rounds, and keeps within what fits.
export class Writer {
	private cursor = 0
	private readonly view: DataView<ArrayBuffer>

	constructor(size: number) {
		this.view = new DataView(new ArrayBuffer(size))
	}

	get bytes() {
		return new Uint8Array(this.view.buffer, 0, this.cursor)
	}

	private next(size: number) {
		const at = this.cursor
		this.cursor = at + size
		return at
	}

	// A count that is only known once what it counts is written.
	count(at: number, value: number) {
		this.view.setUint8(at, value)
	}

	f64(value: number) {
		this.view.setFloat64(this.next(8), value)
	}

	f32(value: number) {
		this.view.setFloat32(this.next(4), value)
	}

	i8(value: number) {
		this.view.setInt8(this.next(1), whole(value, -127, 127))
	}

	i16(value: number) {
		this.view.setInt16(this.next(2), whole(value, -32_767, 32_767))
	}

	u8(value: number) {
		this.view.setUint8(this.next(1), whole(value, 0, 255))
	}

	u16(value: number) {
		this.view.setUint16(this.next(2), whole(value, 0, 65_535))
	}

	u32(value: number) {
		this.view.setUint32(this.next(4), value)
	}
}

// Past the end it reads zeros and is broken from then on, so whoever reads asks once, at the end.
export class Reader {
	broken = false
	private cursor = 0
	private readonly view: DataView

	constructor(bytes: Uint8Array) {
		this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	}

	get over() {
		return this.cursor >= this.view.byteLength
	}

	// All of it was read, and nothing beyond.
	get complete() {
		return !this.broken && this.over
	}

	// The next byte, which stays the next.
	get peek() {
		return this.over ? -1 : this.view.getUint8(this.cursor)
	}

	private next(size: number, read: (at: number) => number) {
		const at = this.cursor
		if (at + size > this.view.byteLength) {
			this.broken = true
			this.cursor = this.view.byteLength
			return 0
		}
		this.cursor = at + size
		return read(at)
	}

	f64() {
		return this.next(8, at => this.view.getFloat64(at))
	}

	f32() {
		return this.next(4, at => this.view.getFloat32(at))
	}

	i8() {
		return this.next(1, at => this.view.getInt8(at))
	}

	i16() {
		return this.next(2, at => this.view.getInt16(at))
	}

	u8() {
		return this.next(1, at => this.view.getUint8(at))
	}

	u16() {
		return this.next(2, at => this.view.getUint16(at))
	}

	u32() {
		return this.next(4, at => this.view.getUint32(at))
	}
}
