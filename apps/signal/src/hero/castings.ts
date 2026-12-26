import {Number} from 'effect'

// The knight's stone, steel and leather as the sculptor left them in `knight.bin`: three counts, 18 bytes for every point, the corners of the triangles, then those of the outline.
import {BufferAttribute, BufferGeometry} from 'three'

import {clamp, forRange} from '#rules/math.ts'

const HEAD = 12
const LONG = 18
// Steps of a metre, of a direction and of a pen's width in the file.
const FINE = {nib: 12_000, normal: 126, place: 25_000, uv: 49_152}
// The leather of the handle is longer than it was sculpted: from where, over how much, and by how much.
const LEATHER = {from: 0.076, longer: 0.067, over: 0.102, part: 9}

export type Castings = {readonly outline: BufferGeometry; readonly stone: BufferGeometry}

export function castingsOf(bytes: ArrayBuffer) {
	const file = new DataView(bytes)
	const count = file.getUint32(0, true)
	const corners = file.getUint32(4, true)
	const place = new Float32Array(3 * count)
	const normal = new Float32Array(3 * count)
	const nib = new Float32Array(3 * count)
	const uv = new Float32Array(2 * count)
	const pair = new Float32Array(2 * count)
	forRange(0, count, index => {
		const at = HEAD + index * LONG
		forRange(0, 3, axis => {
			place[3 * index + axis] = file.getInt16(at + 2 * axis, true) / FINE.place
			normal[3 * index + axis] = file.getInt8(at + 6 + axis) / FINE.normal
			nib[3 * index + axis] = file.getInt8(at + 9 + axis) / FINE.nib
		})
		uv[2 * index] = file.getUint16(at + 12, true) / FINE.uv
		uv[Number.increment(2 * index)] = file.getUint16(at + 14, true) / FINE.uv
		pair[2 * index] = file.getUint8(at + 16)
		pair[Number.increment(2 * index)] = file.getUint8(at + 17)
		const high = place[Number.increment(3 * index)] ?? 0
		if (pair[2 * index] === LEATHER.part && high > LEATHER.from) {
			place[Number.increment(3 * index)] = high + LEATHER.longer * clamp((high - LEATHER.from) / LEATHER.over)
		}
	})
	const stone = new BufferGeometry()
	stone.setAttribute('nib', new BufferAttribute(nib, 3))
	stone.setAttribute('normal', new BufferAttribute(normal, 3))
	stone.setAttribute('pair', new BufferAttribute(pair, 2))
	stone.setAttribute('position', new BufferAttribute(place, 3))
	stone.setAttribute('uv', new BufferAttribute(uv, 2))
	const start = HEAD + count * LONG
	stone.setIndex(new BufferAttribute(new Uint16Array(bytes, start, corners), 1))
	const outline = new BufferGeometry()
	outline.attributes = stone.attributes
	outline.setIndex(new BufferAttribute(new Uint16Array(bytes, start + 2 * corners), 1))
	return {outline, stone} satisfies Castings
}
