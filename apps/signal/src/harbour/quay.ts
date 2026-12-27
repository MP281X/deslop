// Reads the harbour as `#sculpt/harbour.ts` wrote it: a header that says where each list lies, then the lists.
import {Array, Effect, Schema} from 'effect'

import {Box3, BufferAttribute, BufferGeometry, Mesh, Sphere, Vector3} from 'three'
import type {Material} from 'three'

import {forRange} from '#rules/math.ts'

const List = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.String])
const Header = Schema.fromJsonString(Schema.Struct({i: List, k: List, p: List, s: List, u: List}))

function mapped(from: ArrayLike<number>, read: (stored: number) => number) {
	const out = new Float32Array(from.length)
	forRange(0, from.length, index => {
		out[index] = read(from[index] ?? 0)
	})
	return out
}

export const readQuay = Effect.fn('Quay.readQuay')(function* (file: ArrayBuffer) {
	const size = new DataView(file).getUint32(0, true)
	const header = yield* Schema.decodeEffect(Header)(new TextDecoder().decode(new Uint8Array(file, 4, size)))
	const start = 4 + Math.ceil(size / 4) * 4
	return {
		index: new Uint32Array(file, start + header.i[0], header.i[1]),
		info: new Uint8Array(file, start + header.k[0], header.k[1]),
		position: mapped(new Int32Array(file, start + header.p[0], header.p[1]), stored => stored * 0.001),
		solid: new Uint32Array(file, start + header.s[0], header.s[1]),
		uv: mapped(new Uint16Array(file, start + header.u[0], header.u[1]), stored => stored / 65_000)
	}
})

// One mesh for each part, so that whatever lies behind the camera is left out. They all share the same corners.
export function buildQuay(
	quay: Effect.Success<ReturnType<typeof readQuay>>,
	parts: readonly (readonly [number, number])[],
	paint: Material
) {
	const position = new BufferAttribute(quay.position, 3)
	const uv = new BufferAttribute(quay.uv, 2)
	const paints = new BufferAttribute(quay.info, 4)
	const index = new BufferAttribute(quay.index, 1)
	const point = new Vector3()
	return Array.map(parts, part => {
		const start = part[0]
		const geometry = new BufferGeometry()
			.setAttribute('position', position)
			.setAttribute('uv', uv)
			.setAttribute('info', paints)
			.setIndex(index)
		geometry.setDrawRange(start, part[1])
		const box = new Box3()
		forRange(start, start + part[1], corner => {
			box.expandByPoint(point.fromBufferAttribute(position, quay.index[corner] ?? 0))
		})
		geometry.boundingSphere = box.getBoundingSphere(new Sphere())
		return new Mesh(geometry, paint)
	})
}
