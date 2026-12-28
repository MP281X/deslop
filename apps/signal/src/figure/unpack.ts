// A packed body as the graphics chip reads it. Runs in the worker.
import {Array, MutableRef, Number} from 'effect'

import {ART} from './packs.ts'
import type {FigurePack} from './packs.ts'

import {atNum, forRange, smaller} from '#rules/math.ts'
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
	const x = atNum(from, at)
	const y = atNum(from, Number.increment(at))
	const z = atNum(from, at + 2)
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
			const scale = Math.floor(atNum(from, o) / 256) % 256 >= 2 ? 4096 : 2048
			forRange(0, 3, j => {
				verts.setFloat32(v + j * 4, atNum(from, o + 2 + j) / scale, true)
			})
			forRange(0, 8, j => {
				verts.setInt8(v + 12 + j, atNum(from, o + 5 + j))
			})
			verts.setUint16(v + 20, atNum(from, o), true)
			verts.setUint16(v + 22, atNum(from, Number.increment(o)), true)
			flat.setUint16(i * 8, smaller(65_535, atNum(from, o + 13) * 16), true)
			flat.setUint16(i * 8 + 2, smaller(65_535, atNum(from, o + 14) * 16), true)
			flat.setUint8(i * 8 + 4, atNum(from, o + 15))
			flat.setUint8(i * 8 + 5, atNum(from, o + 16))
			flat.setUint16(i * 8 + 6, atNum(from, o + 17), true)
		})
		return {flat: new Uint8Array(flat.buffer), verts: new Uint8Array(verts.buffer)}
	}

	private strokes(from: Int32Array) {
		const strokes = new Float32Array(this.pack.strokes * STROKE)
		const kinds = new Uint32Array(strokes.buffer)
		forRange(0, this.pack.strokes, i => {
			const o = i * STROKE
			strokes.set(
				Array.makeBy(6, j => atNum(from, o + j) / 2048),
				o
			)
			strokes.set(toUnit(from, o + 6), o + 6)
			strokes.set(toUnit(from, o + 9), o + 9)
			strokes[o + 12] = atNum(from, o + 12) / 4
			strokes[o + 13] = (atNum(from, o + 13) * 5) / 1024
			kinds[o + 14] = atNum(from, o + 14)
		})
		return new Uint8Array(strokes.buffer)
	}

	private art(format: {readonly astc: boolean}) {
		const at = this.press.get(ART.w * ART.h * 4)
		const read = MutableRef.make(this.pack.body)
		Array.forEach(this.pack.cuts, (length, colour) => {
			const top = this.press.mark()
			const packed = putBytes(this.press, this.bytes.subarray(read.current, read.current + length))
			this.press.soft(at + colour, 4, ART.w, ART.h, atNum(this.pack.steps, colour), packed)
			this.press.drop(top)
			read.current += length
		})
		return paintLevels(this.press, {...ART, ...format, at})
	}
}
