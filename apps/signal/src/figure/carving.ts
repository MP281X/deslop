// Rigid sculptures: eleven bytes per point, a shared wash instead of a garment map,
// and crease endpoints by index. See dev/blender/keepers.py for the other half.
import type {FigurePack} from './packs.ts'
import type {FigureMesh} from './unpack.ts'

import {forRange} from '#rules/math.ts'
import {paintLevels} from '#stretch/press.ts'
import type {Press} from '#stretch/press.ts'

export function carving(
	press: Press,
	pack: FigurePack,
	bytes: ArrayBuffer,
	format: {readonly astc: boolean}
): FigureMesh {
	const parcel = new DataView(bytes)
	const verts = new DataView(new ArrayBuffer(pack.points * 24))
	const flat = new DataView(new ArrayBuffer(pack.points * 8))
	forRange(0, pack.points, i => {
		const start = i * 11
		const x = parcel.getInt16(start, true)
		const y = parcel.getInt16(start + 2, true)
		const z = parcel.getInt16(start + 4, true)
		const v = i * 24
		verts.setFloat32(v, x / 2048, true)
		verts.setFloat32(v + 4, y / 2048, true)
		verts.setFloat32(v + 8, z / 2048, true)
		forRange(0, 3, n => {
			const normal = parcel.getInt8(start + 6 + n)
			verts.setInt8(v + 12 + n, normal)
			verts.setInt8(v + 16 + n, normal)
		})
		verts.setUint8(v + 20, parcel.getUint8(start + 9))
		verts.setUint8(v + 21, 2)
		const dye = parcel.getUint8(start + 10)
		const at = i * 8
		flat.setUint16(at, 32_768 + 4 * x + 2 * z, true)
		flat.setUint16(at + 2, 55_000 - 4 * y + z, true)
		flat.setUint8(at + 4, dye)
		flat.setUint8(at + 6, dye * 13)
	})
	const first = pack.points * 11
	const index = Uint8Array.from(new Uint8Array(bytes, first, pack.corners * 2))
	const lines = first + pack.corners * 2
	const strokes = new DataView(new ArrayBuffer(pack.strokes * 60))
	forRange(0, pack.strokes, i => {
		const base = lines + i * 10
		const a = parcel.getUint16(base, true)
		const b = parcel.getUint16(base + 2, true)
		const at = i * 60
		forRange(0, 3, n => {
			strokes.setFloat32(at + n * 4, verts.getFloat32(a * 24 + n * 4, true), true)
			strokes.setFloat32(at + 12 + n * 4, verts.getFloat32(b * 24 + n * 4, true), true)
			strokes.setFloat32(at + 24 + n * 4, parcel.getInt8(base + 4 + n) / 127, true)
			strokes.setFloat32(at + 36 + n * 4, parcel.getInt8(base + 7 + n) / 127, true)
		})
		strokes.setFloat32(at + 48, (i * 0.618) % 1, true)
		strokes.setFloat32(at + 52, 0.93, true)
		strokes.setUint32(at + 56, parcel.getUint8(a * 11 + 9), true)
	})
	const mark = press.mark()
	const length = pack.art.w * pack.art.h
	const at = press.get(length * 4)
	const wash = new Uint32Array(press.memory.buffer, at, length)
	forRange(0, length, i => {
		wash[i] = parcel.getUint8(lines + pack.strokes * 10 + i) * 256
	})
	const art = paintLevels(press, {...pack.art, ...format, at})
	press.drop(mark)
	return {
		art,
		flat: new Uint8Array(flat.buffer),
		index,
		strokes: new Uint8Array(strokes.buffer),
		verts: new Uint8Array(verts.buffer)
	}
}
