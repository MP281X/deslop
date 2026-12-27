import {Array, MutableList, Number, Predicate, Option} from 'effect'

import {BufferGeometry, BufferAttribute, InstancedMesh, Matrix4, Vector3} from 'three'
import type {Material} from 'three'

import {END} from '#places/foundry.ts'
import type {Causeway} from '#places/foundry.ts'
import {forRange, shown} from '#rules/math.ts'

// Join the sampled cross sections directly. Neither the shader nor the collision surface approximates the other.
export function causeway(land: Causeway) {
	const count = (END - 7) * 22
	const xyz = new Float32Array(count * 3)
	const uv = new Float32Array(count * 2)
	const pigment = new Float32Array(count * 3)
	const modes = new Float32Array(count)
	const triangles = new Uint16Array((END - 8) * 66)
	const cursor = {base: 0, index: 0}
	function strip(left: number, right: number, low: number, high: number, mode: number) {
		forRange(8, Number.increment(END), z => {
			const row = land.section(z)
			const base: number = cursor.base
			xyz.set([row.x + row.w * left, row.y + low, z, row.x + row.w * right, row.y + high, z], base * 3)
			uv.set([left, 0, right, 1], base * 2)
			pigment.set([0.39, 0.31, 0.34, 0.44, 0.42, 0.47], base * 3)
			modes.set([mode, mode], base)
			if (z > 8) {
				triangles.set(
					[base - 2, base, Number.decrement(base), Number.decrement(base), base, Number.increment(base)],
					cursor.index
				)
				cursor.index += 6
			}
			cursor.base += 2
		})
	}
	strip(-1, 1, 0, 0, 1)
	Array.forEach([-1, 1], side => {
		strip(side, side, -2.1, 0, 0)
		strip(side, side, 0.7, 0.92, 0)
		strip(side, side * 1.04, 0.92, 0.92, 0)
		strip(side, side * 1.04, 0.7, 0.7, 0)
		strip(side * 1.04, side * 1.04, 0.7, 0.92, 0)
	})
	const geom = new BufferGeometry()
	geom.setAttribute('position', new BufferAttribute(xyz, 3))

	geom.setAttribute('pigment', new BufferAttribute(pigment, 3))
	geom.setAttribute('mode', new BufferAttribute(modes, 1))
	geom.setAttribute('uv', new BufferAttribute(uv, 2))
	geom.setIndex(new BufferAttribute(triangles, 1))
	geom.computeVertexNormals()
	return geom
}

function transform(x: number, y: number, z: number, angle: number, scale = 1) {
	return new Matrix4()
		.makeRotationY(angle)
		.scale(new Vector3(1, scale, 1))
		.setPosition(x, y, z)
}

export function districts(land: Causeway, kit: readonly BufferGeometry[], material: Material) {
	return {
		sections: Array.makeBy(15, block => {
			const z = 8 + block * 64
			const district = Math.floor(shown(land.seed + Math.floor(block / 4) * 751) * 3)
			const placements = Array.makeBy(kit.length, () => MutableList.make<Matrix4>())
			function add(index: number, matrix: Matrix4) {
				const batch = placements[index]
				if (Predicate.isNotUndefined(batch)) MutableList.append(batch, matrix)
			}
			add(16, transform(0, 0, z, 0))
			forRange(z, Number.min(END, z + 64), s => {
				const row = land.section(s)
				Array.forEach([-1, 1], side => {
					if (s % 2 === 0) add(1, transform(row.x + side * row.w, row.y, s, 0))
					const salt = land.seed + s * 337 + side * 153
					const turn = side < 0 ? Math.PI : 0
					if (s % 64 === 24 && s > 28 && side === (shown(land.seed + s) > 0.5 ? 1 : -1)) {
						add(15, transform(row.x + side * (row.w + 1.86), row.y, s, turn))
					}
					if (s % 16 === 0 && s > 24) {
						const face = shown(salt) < 0.51 ? district : Math.floor(shown(salt + 2) * 3)
						const x = row.x + side * (row.w + 13.8 + shown(salt + 3) * 5)
						add(7 + face, transform(x, row.y, s, turn, 0.82 + shown(salt + 4) * 0.45))
						if (shown(salt + 5) < 0.19) add(13, transform(x + side * 3, row.y, s, turn))
					}
					if (s % 24 === 0) {
						const height = 0.61 + shown(salt + 7) * 1.8
						add(
							10 + Math.floor(shown(salt + 6) * 3),
							transform(row.x + side * (29 + shown(salt + 11) * 18), row.y, s, turn, height)
						)
						add(14, transform(side * 72, 0, s, Math.PI / 2, 1.3 + 0.38 * side))
					}
				})
			})
			return {
				meshes: Array.getSomes(
					Array.map(placements, (batch, i) => {
						const geometry = kit[i]
						const matrices = MutableList.toArray(batch)
						if (Predicate.isUndefined(geometry) || Array.isArrayEmpty(matrices)) return Option.none()
						const mesh = new InstancedMesh(geometry, material, batch.length)
						Array.forEach(matrices, (matrix, index) => {
							mesh.setMatrixAt(index, matrix)
						})
						return Option.some(mesh)
					})
				),
				z
			}
		})
	}
}
