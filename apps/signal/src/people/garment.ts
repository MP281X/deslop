// The skin of a figure while it is cut and sewn: corners that hang on a bone, and the paint of each.
import {Array, Function, MutableHashMap, Number, Option, Tuple, pipe} from 'effect'

import {Float32BufferAttribute, InstancedBufferGeometry} from 'three'

import {HERE, cross, minus, unit} from './vectors.ts'

import {forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// More corners than any figure has.
const ROOM = 8192
const SQUARE: readonly Uv[] = [
	[0, 0],
	[1, 0],
	[1, 1],
	[0, 1]
]
type Uv = readonly [number, number]
export class Garment {
	private corners = 0
	private readonly bones = new Float64Array(ROOM * 3)
	private readonly index = new Uint16Array(ROOM * 3)
	private indices = 0
	private readonly normals = new Float64Array(ROOM * 3)
	private readonly places = new Float64Array(ROOM * 3)
	private readonly tiles = new Float64Array(ROOM * 4)

	poly(bone: number, points: readonly Vec3[], options: {readonly light: number; readonly tile: number}) {
		const first = points[0] ?? HERE
		const normal = unit(cross(minus(points[1] ?? HERE, first), minus(points[2] ?? HERE, first)))
		const start = this.corners
		Array.forEach(points, (point, i) => {
			const uv = SQUARE[i] ?? [0, 0]
			const corner = this.corners
			this.places.set(point, corner * 3)
			this.normals.set(normal, corner * 3)
			this.tiles.set([uv[0], uv[1], options.tile, options.light], corner * 4)
			this.bones.set([bone, bone, 0], corner * 3)
			this.corners += 1
		})
		forRange(2, points.length, i => {
			this.index.set([start, Number.decrement(start + i), start + i], this.indices)
			this.indices += 3
		})
	}

	// Corners of one bone at one place share a number.
	private weldOf(i: number) {
		const x = Number.round(1000 * (this.places[i] ?? 0), 0)
		const y = Number.round(1000 * (this.places[Number.increment(i)] ?? 0), 0)
		const z = Number.round(1000 * (this.places[i + 2] ?? 0), 0)
		return (this.bones[i] ?? 0) * 68_719_476_736 + x * 16_777_216 + y * 4096 + z
	}

	// The way the pen pushes a corner. Planes keep their own hard normals, but the ink turns smoothly round a cheek or a plate.
	private pens() {
		const sums = new Float64Array(this.corners * 3)
		const pens = new Float32Array(this.corners * 3)
		const keys = Array.makeBy(this.corners, corner => this.weldOf(corner * 3))
		const welds = MutableHashMap.fromIterable(Array.map(keys, (key, corner) => Tuple.make(key, corner * 3)))
		const owners = Array.map(keys, key => pipe(welds, MutableHashMap.get(key), Option.getOrElse(Function.constant(0))))
		Array.forEach(owners, (owner, corner) => {
			forRange(0, 3, axis => {
				sums[owner + axis] = (sums[owner + axis] ?? 0) + (this.normals[corner * 3 + axis] ?? 0)
			})
		})
		Array.forEach(owners, (owner, corner) => {
			pens.set(unit([sums[owner] ?? 0, sums[Number.increment(owner)] ?? 0, sums[owner + 2] ?? 0]), corner * 3)
		})
		return pens
	}

	finish() {
		const geometry = new InstancedBufferGeometry()
		const give = (name: string, values: Float32Array | Float64Array, size: number) => {
			geometry.setAttribute(name, new Float32BufferAttribute(values.subarray(0, this.corners * size), size))
		}
		give('position', this.places, 3)

		give('normal', this.normals, 3)
		give('tile', this.tiles, 4)
		give('joints', this.bones, 3)
		give('pen', this.pens(), 3)
		geometry.setIndex(Array.fromIterable(this.index.subarray(0, this.indices)))
		return geometry
	}
}

export type Sewn = ReturnType<Garment['finish']>
