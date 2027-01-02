// Revolve a foot, shoulder, painted band and hollow lip in the kit's packed
// vertex format. Each course has its own normals at the glaze line.
import {Array, Number, Predicate} from 'effect'

import type {GroveMeshData} from './grove.ts'

import {forRange} from '#rules/math.ts'

const PROFILE = [
	[0, 0.29],
	[0.09, 0.33],
	[0.38, 0.49],
	[0.61, 0.5],
	[0.67, 0.49],
	[0.79, 0.41],
	[0.91, 0.22],
	[0.94, 0.27],
	[1, 0.27],
	[1, 0.19],
	[0.88, 0.17]
] as const
const SIDES = 12
export function jar() {
	const count = Number.decrement(PROFILE.length) * SIDES
	const vertices = new Uint8Array(count * 80)
	const indices = new Uint16Array(count * 6)
	const view = new DataView(vertices.buffer)
	Array.forEach(PROFILE, (top, row) => {
		const foot = PROFILE[Number.decrement(row)]
		if (Predicate.isUndefined(foot)) return
		const slope = Math.atan2(foot[1] - top[1], top[0] - foot[0])
		forRange(0, SIDES, k => {
			const quad = Number.decrement(row) * SIDES + k
			forRange(0, 4, i => {
				const ring = i < 2 ? foot : top
				const angle = ((k + (i % 2)) * 2 * Math.PI) / SIDES
				const offset = (quad * 4 + i) * 20
				view.setInt16(offset, Number.round(1024 * Math.cos(angle) * ring[1], 0), true)
				view.setInt16(offset + 2, Number.round(1024 * ring[0], 0), true)
				view.setInt16(offset + 4, Number.round(1024 * Math.sin(angle) * ring[1], 0), true)
				view.setInt16(offset + 6, row === 4 || row === 8 ? 3 : 30, true)
				view.setInt8(offset + 8, Math.cos(angle) * Math.cos(slope) * 127)
				view.setInt8(offset + 9, Math.sin(slope) * 127)
				view.setInt8(offset + 10, Math.sin(angle) * Math.cos(slope) * 127)
				vertices[offset + 16] = row === 10 ? 72 : 194
			})
			indices.set(
				Array.map([0, 2, 1, 1, 2, 3], n => quad * 4 + n),
				quad * 6
			)
		})
	})
	return {
		count: indices.length,
		indices: new Uint8Array(indices.buffer),
		name: 'ward_jar',
		vertices
	} satisfies GroveMeshData
}
