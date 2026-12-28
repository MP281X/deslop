// A packed body as the graphics chip reads it. Runs in the worker.
import {Array, MutableRef, Number} from 'effect'

import type {FigurePack} from './packs.ts'

import {forRange, smaller} from '#rules/math.ts'
import {paintLevels, putBytes} from '#stretch/press.ts'
import type {Press} from '#stretch/press.ts'

// Numbers of a point and of a stroke, as they were packed.
const POINT = 18
const STROKE = 15

export type FigureMesh = {
	readonly art: readonly Uint8Array<ArrayBuffer>[]
	readonly flat: Uint8Array<ArrayBuffer>
	readonly index: Uint8Array<ArrayBuffer>
	readonly strokes: Uint8Array<ArrayBuffer>
	readonly verts: Uint8Array<ArrayBuffer>
}

function toUnit(from: Int32Array, at: number) {
	const x = from[at] ?? 0
	const y = from[Number.increment(at)] ?? 0
	const z = from[at + 2] ?? 0
	const far = Math.hypot(x, y, z)
	return far > 0 ? [x / far, y / far, z / far] : [0, 0, 0]
}

export class Unpacker {
	private readonly bytes: Uint8Array
	private readonly pack: FigurePack
	private readonly press: Press

	constructor(press: Press, pack: FigurePack, bytes: Uint8Array) {
		this.press = press
		this.pack = pack
		this.bytes = bytes
	}

	unpack(format: {readonly astc: boolean}) {
		const top = this.press.mark()
		const mesh = this.body()
		this.press.drop(top)
		const art = this.art(format)
		this.press.drop(top)
		return {...mesh, art} satisfies FigureMesh
	}

	private body() {
		const points = this.press.get(this.pack.points * POINT * 4)
		const corners = this.press.get(this.pack.corners * 4)
		const strokes = this.press.get(this.pack.strokes * STROKE * 4)
		const packed = putBytes(this.press, this.bytes.subarray(0, this.pack.body))
		this.press.body(points, this.pack.points, corners, this.pack.corners, strokes, this.pack.strokes, packed)
		// A row of short numbers ends on a whole word.
		const index = new Uint16Array(Math.ceil(this.pack.corners / 2) * 2)
		index.set(this.read(corners, this.pack.corners))
		return {
			...this.points(this.read(points, this.pack.points * POINT)),
			index: new Uint8Array(index.buffer),
			strokes: this.strokes(this.read(strokes, this.pack.strokes * STROKE))
		}
	}

	private read(at: number, count: number) {
		return new Int32Array(this.press.memory.buffer, at, count)
	}

	// Where a point is and which way it looks, and its place in the picture with what it is made of.
	private points(from: Int32Array) {
		const verts = new DataView(new ArrayBuffer(this.pack.points * 24))
		const flat = new DataView(new ArrayBuffer(this.pack.points * 8))
		forRange(0, this.pack.points, i => {
			const o = i * POINT
			const v = i * 24
			// Of the fine parts, twice as fine.
			const scale = Math.floor((from[o] ?? 0) / 256) % 256 >= 2 ? 4096 : 2048
			forRange(0, 3, j => {
				verts.setFloat32(v + j * 4, (from[o + 2 + j] ?? 0) / scale, true)
			})
			forRange(0, 8, j => {
				verts.setInt8(v + 12 + j, from[o + 5 + j] ?? 0)
			})
			verts.setUint16(v + 20, from[o] ?? 0, true)
			verts.setUint16(v + 22, from[Number.increment(o)] ?? 0, true)
			flat.setUint16(i * 8, smaller(65_535, (from[o + 13] ?? 0) * 16), true)
			flat.setUint16(i * 8 + 2, smaller(65_535, (from[o + 14] ?? 0) * 16), true)
			flat.setUint8(i * 8 + 4, from[o + 15] ?? 0)
			flat.setUint8(i * 8 + 5, from[o + 16] ?? 0)
			flat.setUint16(i * 8 + 6, from[o + 17] ?? 0, true)
		})
		return {flat: new Uint8Array(flat.buffer), verts: new Uint8Array(verts.buffer)}
	}

	private strokes(from: Int32Array) {
		const strokes = new Float32Array(this.pack.strokes * STROKE)
		const kinds = new Uint32Array(strokes.buffer)
		forRange(0, this.pack.strokes, i => {
			const o = i * STROKE
			strokes.set(
				Array.makeBy(6, j => (from[o + j] ?? 0) / 2048),
				o
			)
			strokes.set(toUnit(from, o + 6), o + 6)
			strokes.set(toUnit(from, o + 9), o + 9)
			strokes[o + 12] = (from[o + 12] ?? 0) / 4
			strokes[o + 13] = ((from[o + 13] ?? 0) * 5) / 1024
			kinds[o + 14] = from[o + 14] ?? 0
		})
		return new Uint8Array(strokes.buffer)
	}

	private art(format: {readonly astc: boolean}) {
		const at = this.press.get(this.pack.art.w * this.pack.art.h * 4)
		const read = MutableRef.make(this.pack.body)
		Array.forEach(this.pack.cuts, (length, colour) => {
			const top = this.press.mark()
			const packed = putBytes(this.press, this.bytes.subarray(read.current, read.current + length))
			this.press.soft(at + colour, 4, this.pack.art.w, this.pack.art.h, this.pack.steps[colour] ?? 0, packed)
			this.press.drop(top)
			read.current += length
		})
		return paintLevels(this.press, {...this.pack.art, ...format, at})
	}
}
