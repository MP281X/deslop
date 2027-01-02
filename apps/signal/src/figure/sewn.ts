// The hero as dev/blender/hero.py made him: the graphics chip's own buffers one after the other, then his painted sheet.
import type {FigurePack} from './packs.ts'
import type {FigureMesh} from './unpack.ts'

import {forRange} from '#rules/math.ts'
import {paintLevels} from '#stretch/press.ts'
import type {Press} from '#stretch/press.ts'

// Buffers that follow each other, every one from a whole word on. Each is its own copy, so it can be sent away.
export class Seams {
	private at = 0
	private readonly bytes: ArrayBuffer

	constructor(bytes: ArrayBuffer) {
		this.bytes = bytes
	}

	take(size: number) {
		const start = this.at
		this.at += Math.ceil(size / 4) * 4
		return Uint8Array.from(new Uint8Array(this.bytes, start, size))
	}

	// Records that are alike: they lie column by column, every byte told by the one above it.
	told(rows: number, stride: number) {
		const columns = this.take(rows * stride)
		const out = new Uint8Array(rows * stride)
		forRange(0, stride, column => {
			forRange(0, rows, row => {
				const at = row * stride + column
				out[at] = (row > 0 ? (out[at - stride] ?? 0) : 0) + (columns[column * rows + row] ?? 0)
			})
		})
		return out
	}

	// What every body begins with, in the order in which it lies there.
	mesh(counts: {readonly corners: number; readonly points: number; readonly strokes: number}) {
		return {
			flat: this.told(counts.points, 8),
			index: this.told(counts.corners, 2),
			strokes: this.take(counts.strokes * 60),
			verts: this.told(counts.points, 24)
		} satisfies Omit<FigureMesh, 'art'>
	}
}

export function sewn(press: Press, pack: FigurePack, bytes: ArrayBuffer, format: {readonly astc: boolean}): FigureMesh {
	const seams = new Seams(bytes)
	const mesh = seams.mesh(pack)
	const sheet = seams.told(pack.art.h, pack.art.w * 4)
	const mark = press.mark()
	const at = press.get(sheet.length)
	new Uint8Array(press.memory.buffer, at, sheet.length).set(sheet)
	const art = paintLevels(press, {...pack.art, ...format, at})
	press.drop(mark)
	return {...mesh, art}
}
