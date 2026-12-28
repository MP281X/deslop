// Pick against the actual, possibly sloping, triangles of each resident stretch.
// Index once per layer. Neighbouring stretches share neither indices nor lifetimes.
import {Array, MutableHashMap, Number, Option, Predicate, pipe} from 'effect'

import type {Engine} from '#render/engine.ts'
import type {BlockModel} from '#render/pack.ts'
import {asBytes, isBlockLayer} from '#render/streams.ts'
import type {ResidentBlock, TerrainLayer} from '#render/streams.ts'
import {atNum, forRange, larger, smaller} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

// Side of one square in metres.
const CELL = 0.5
const AXES = ['x', 'y', 'z'] as const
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
		this.normal.cross(this.edge.difference(this.b, this.a), this.side.difference(this.c, this.a))
		const length = this.normal.length()
		if (length < 1e-7) return false
		this.normal.scale(1 / length)
		if (this.normal.dot(sign) < 0) this.normal.scale(-1)
		return true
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
			if (this.face.orient(sign.put(atNum(bytes, start + 12), atNum(bytes, start + 13), atNum(bytes, start + 14)))) {
				this.store(i)
			}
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

function corner(p: Vec, vertices: Float32Array, index: number) {
	const q = index * 3
	p.put(atNum(vertices, q), atNum(vertices, Number.increment(q)), atNum(vertices, q + 2))
}

// The same bins used by the lens already enclose every row, even where an
// awning or stair crosses the next square. A ray first visits those bounds,
// then unfolds only the full-size forms it can touch, never their far meshes.
class Masonry {
	private readonly face = new Face()
	private readonly centre = new Vec()
	private readonly from = new Vec()
	private readonly to = new Vec()
	private readonly sign = new Vec()
	private readonly mid = new Vec()
	private readonly half = new Vec()
	private readonly corners = new WeakMap<ResidentBlock, MutableHashMap.MutableHashMap<number, Float32Array>>()
	private readonly models: readonly BlockModel[]
	constructor(models: readonly BlockModel[]) {
		this.models = models
	}
	private meets(x: number, y: number, z: number, r: number) {
		return (
			Math.abs(x - this.mid.x) <= r + this.half.x &&
			Math.abs(y - this.mid.y) <= r + this.half.y &&
			Math.abs(z - this.mid.z) <= r + this.half.z
		)
	}
	visit(block: ResidentBlock, a: Vec, b: Vec, see: (face: Face) => void) {
		this.from.put(smaller(a.x, b.x), smaller(a.y, b.y), smaller(a.z, b.z))
		this.to.put(larger(a.x, b.x), larger(a.y, b.y), larger(a.z, b.z))
		const [x, y, z] = block.origin
		this.mid.put((a.x + b.x) * 0.5 - x, (a.y + b.y) * 0.5 - y, (a.z + b.z) * 0.5 - z)
		this.half.put(Math.abs(b.x - a.x) * 0.5, Math.abs(b.y - a.y) * 0.5, Math.abs(b.z - a.z) * 0.5)
		const regions: ResidentBlock['regions'] = block.regions
		for (const bin of regions.bins) {
			if (this.meets(bin.x, bin.y, bin.z, bin.side)) {
				for (const j of bin.ids) {
					const p = j * 4
					if (
						this.meets(
							atNum(regions.rays, p),
							atNum(regions.rays, Number.increment(p)),
							atNum(regions.rays, p + 2),
							atNum(regions.rays, p + 3)
						)
					) {
						this.row(block, j, see)
					}
				}
			}
		}
	}
	private placed(form: BlockModel, block: ResidentBlock, i: number) {
		const cache = this.corners.get(block) ?? MutableHashMap.empty<number, Float32Array>()
		this.corners.set(block, cache)
		const previous = Option.getOrUndefined(MutableHashMap.get(cache, i))
		if (Predicate.isNotUndefined(previous)) return previous
		const vertices = new Float32Array((form.v.length / 8) * 3)
		forRange(0, vertices.length, k => {
			const n = k % 3
			const q = i + n
			const p = ((k - n) / 3) * 8
			const x = atNum(form.v, p)
			const y = atNum(form.v, Number.increment(p))
			const z = atNum(form.v, p + 2)

			const local = Math.fround(
				atNum(block.v, q) * x + atNum(block.v, q + 4) * y + atNum(block.v, q + 8) * z + atNum(block.v, q + 12)
			)
			vertices[k] = local + atNum(block.origin, n)
		})
		MutableHashMap.set(cache, i, vertices)
		return vertices
	}
	private row(block: ResidentBlock, j: number, see: (face: Face) => void) {
		const mesh = block.regions.slots[atNum(block.regions.meta, j * 4)]?.mesh
		if (Predicate.isUndefined(mesh)) return
		const form = this.models[mesh]
		if (Predicate.isUndefined(form) || (mesh !== 4 && form.edges.byteLength === 0)) return
		const i = j * 20
		this.centre.put(
			atNum(block.v, i + 12) + block.origin[0],
			atNum(block.v, i + 13) + block.origin[1],
			atNum(block.v, i + 14) + block.origin[2]
		)
		const vertices = this.placed(form, block, i)
		forRange(0, form.i.length / 3, triangle => {
			const q = triangle * 3
			corner(this.face.a, vertices, atNum(form.i, q))
			corner(this.face.b, vertices, atNum(form.i, Number.increment(q)))
			corner(this.face.c, vertices, atNum(form.i, q + 2))
			if (
				Array.some(AXES, axis => {
					const a = this.face.a[axis]
					const b = this.face.b[axis]
					const c = this.face.c[axis]
					return larger(a, larger(b, c)) < this.from[axis] || smaller(a, smaller(b, c)) > this.to[axis]
				})
			) {
				return
			}
			this.sign
				.sum(this.face.a, this.face.b)
				.add(this.face.c)
				.scale(1 / 3)
				.add(this.centre, -1)
			if (this.face.orient(this.sign)) see(this.face)
		})
	}
}

export class Surface {
	private readonly masonry: Masonry
	readonly point = new Vec()
	readonly normal = new Vec()
	private readonly near = new Vec()
	private readonly far = new Vec()
	private readonly layers = new WeakMap<TerrainLayer, Grid>()
	private readonly engine: Engine
	constructor(engine: Engine) {
		this.engine = engine
		this.masonry = new Masonry(engine.models)
	}
	private visit(see: (face: Face) => void) {
		for (const area of MutableHashMap.values(this.engine.areas)) {
			Option.map(area.block, block => this.masonry.visit(block, this.near, this.far, see))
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
		this.near.put(this.point.x - radius, this.point.y - radius, this.point.z - radius)
		this.far.put(this.point.x + radius, this.point.y + radius, this.point.z + radius)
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
