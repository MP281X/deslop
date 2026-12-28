// Pick against the actual, possibly sloping, triangles of each resident stretch.
// Index once per layer. Neighbouring stretches share neither indices nor lifetimes.
import {Array, MutableHashMap, Number, Option, pipe} from 'effect'

import type {Engine} from '#render/engine.ts'
import {asBytes, isBlockLayer} from '#render/streams.ts'
import type {TerrainLayer} from '#render/streams.ts'
import {atNum, forRange, larger, smaller} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

// Side of one square in metres.
const CELL = 0.5
// Key space per row; the local country fits in 32 km.
const CELL_STRIDE = 65_536

function cell(metres: number) {
	return Math.floor(metres / CELL)
}
function cells(left: number, right: number, near: number, far: number, visit: (key: number) => void) {
	forRange(cell(left), Number.increment(cell(right)), x => {
		forRange(cell(near), Number.increment(cell(far)), z => visit(x + z * CELL_STRIDE))
	})
}

export class Face {
	readonly a = new Vec()
	readonly b = new Vec()
	readonly c = new Vec()
	readonly normal = new Vec()
	private readonly edge = new Vec()
	private readonly side = new Vec()
	private readonly across = new Vec()
	private readonly point = new Vec()
	private sideOf(a: Vec, b: Vec) {
		return this.across.cross(this.edge.difference(b, a), this.side.difference(this.point, a)).dot(this.normal)
	}
	hit(from: Vec, way: Vec, best: number) {
		const k = way.dot(this.normal)
		if (k > -0.05) return Infinity
		const distance = this.side.difference(this.a, from).dot(this.normal) / k
		if (!Number.between(distance, {maximum: best, minimum: 0})) return Infinity
		this.point.sum(from, way, distance)
		const x = this.sideOf(this.a, this.b)
		const y = this.sideOf(this.b, this.c)
		const z = this.sideOf(this.c, this.a)
		return smaller(x, smaller(y, z)) < -1e-9 && larger(x, larger(y, z)) > 1e-9 ? Infinity : distance
	}
	orient(sign: Vec) {
		this.normal.cross(this.edge.difference(this.b, this.a), this.side.difference(this.c, this.a)).unit()
		if (this.normal.dot(sign) < 0) this.normal.scale(-1)
	}
}

class Grid {
	private readonly points: Float32Array
	private readonly index: Uint32Array
	private readonly offset: Vec3
	private readonly touched: Uint32Array
	private readonly boxes = MutableHashMap.empty<number, number[]>()
	private readonly normals: Float32Array
	private readonly face = new Face()
	private serial = 0
	constructor(layer: TerrainLayer, origin: Vec3) {
		const vertices = asBytes(layer.vertex)
		this.points = new Float32Array(vertices.buffer, vertices.byteOffset, vertices.byteLength / 4)
		this.index = Option.match(layer.index, {
			onNone: () => new Uint32Array(0),
			onSome: array => {
				const bytes = asBytes(array)
				return new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4)
			}
		})
		this.offset = origin
		const length = this.index.byteLength === 0 ? this.points.length / 8 : this.index.length
		this.touched = new Uint32Array(length / 3)
		this.normals = new Float32Array(length)
		const bytes = new Int8Array(vertices.buffer, vertices.byteOffset, vertices.byteLength)
		const sign = new Vec()
		forRange(0, length / 3, i => {
			const start = this.corner(i * 3) * 32
			if (atNum(bytes, start + 29) !== 0 || atNum(bytes, start + 30) !== 0 || atNum(bytes, start + 31) !== 0) return
			this.read(i)
			this.face.orient(sign.put(atNum(bytes, start + 12), atNum(bytes, start + 13), atNum(bytes, start + 14)))
			this.store(i)
		})
	}
	private corner(i: number) {
		return this.index[i] ?? i
	}
	private position(i: number, p: Vec) {
		const j = this.corner(i) * 8
		p.put(
			atNum(this.points, j) + this.offset[0],
			atNum(this.points, Number.increment(j)) + this.offset[1],
			atNum(this.points, j + 2) + this.offset[2]
		)
	}
	private read(i: number) {
		this.position(i * 3, this.face.a)
		this.position(Number.increment(i * 3), this.face.b)
		this.position(i * 3 + 2, this.face.c)
	}
	private store(i: number) {
		const a: Vec = this.face.a
		const b: Vec = this.face.b
		const c: Vec = this.face.c
		this.normals[i * 3] = this.face.normal.x
		this.normals[Number.increment(i * 3)] = this.face.normal.y
		this.normals[i * 3 + 2] = this.face.normal.z
		cells(
			smaller(a.x, smaller(b.x, c.x)),
			larger(a.x, larger(b.x, c.x)),
			smaller(a.z, smaller(b.z, c.z)),
			larger(a.z, larger(b.z, c.z)),
			key => {
				const list = pipe(
					this.boxes,
					MutableHashMap.get(key),
					Option.getOrElse(() => {
						const empty = Array.empty<number>()
						MutableHashMap.set(this.boxes, key, empty)
						return empty
					})
				)
				list[list.length] = i
			}
		)
	}
	visit(a: Vec, b: Vec, see: (face: Face) => void) {
		this.serial = Number.increment(this.serial)
		cells(smaller(a.x, b.x), larger(a.x, b.x), smaller(a.z, b.z), larger(a.z, b.z), key => {
			pipe(
				this.boxes,
				MutableHashMap.get(key),
				Option.map(list => {
					for (const i of list) {
						if (this.touched[i] !== this.serial) {
							this.touched[i] = this.serial
							this.read(i)
							this.face.normal.put(
								atNum(this.normals, i * 3),
								atNum(this.normals, Number.increment(i * 3)),
								atNum(this.normals, i * 3 + 2)
							)
							see(this.face)
						}
					}
				})
			)
		})
	}
}

export class Surface {
	readonly point = new Vec()
	readonly normal = new Vec()
	private readonly near = new Vec()
	private readonly far = new Vec()
	private readonly layers = new WeakMap<TerrainLayer, Grid>()
	private readonly engine: Engine
	constructor(engine: Engine) {
		this.engine = engine
	}
	private visit(see: (face: Face) => void) {
		for (const area of MutableHashMap.values(this.engine.areas)) {
			Option.map(area.body, body => {
				for (const layer of body.layers) {
					if (!isBlockLayer(layer) && layer.kind === 'land') {
						const grid = this.layers.get(layer) ?? new Grid(layer, body.origin)
						this.layers.set(layer, grid)
						grid.visit(this.near, this.far, see)
					}
				}
			})
		}
	}
	around(radius: number, see: (face: Face) => void) {
		this.near.put(this.point.x - radius, 0, this.point.z - radius)
		this.far.put(this.point.x + radius, 0, this.point.z + radius)
		this.visit(see)
	}
	ray(from: Vec, way: Vec, length: number) {
		this.near.set(from)
		this.far.sum(from, way, length)
		const best = {distance: length, found: false}
		this.visit(face => {
			const distance = face.hit(from, way, best.distance)
			if (distance <= best.distance) {
				this.normal.set(face.normal)
				best.distance = distance
				best.found = true
			}
		})
		if (best.found) this.point.sum(from, way, best.distance)
		return best.found
	}
}
