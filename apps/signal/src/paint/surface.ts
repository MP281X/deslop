// Pick against the actual, possibly sloping, triangles of each resident stretch.
import {Array, MutableHashMap, Number, Option, Predicate} from 'effect'

import type {Engine} from '#render/engine.ts'
import {Face, Grid} from '#render/faces.ts'
import type {BlockModel} from '#render/pack.ts'
import {isBlockLayer} from '#render/streams.ts'
import type {ResidentBlock, TerrainLayer} from '#render/streams.ts'
import {f32, forRange, larger, smaller, u32} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

const AXES = ['x', 'y', 'z'] as const

function corner(p: Vec, vertices: Float32Array, index: number) {
	const q = index * 3
	p.put(f32(vertices, q), f32(vertices, Number.increment(q)), f32(vertices, q + 2))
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
							f32(regions.rays, p),
							f32(regions.rays, Number.increment(p)),
							f32(regions.rays, p + 2),
							f32(regions.rays, p + 3)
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
			const x = f32(form.v, p)
			const y = f32(form.v, Number.increment(p))
			const z = f32(form.v, p + 2)

			const local = Math.fround(
				f32(block.v, q) * x + f32(block.v, q + 4) * y + f32(block.v, q + 8) * z + f32(block.v, q + 12)
			)
			vertices[k] = local + (block.origin[n] ?? 0)
		})
		MutableHashMap.set(cache, i, vertices)
		return vertices
	}
	private row(block: ResidentBlock, j: number, see: (face: Face) => void) {
		const mesh = block.regions.slots[u32(block.regions.meta, j * 4)]?.mesh
		if (Predicate.isUndefined(mesh)) return
		const form = this.models[mesh]
		if (Predicate.isUndefined(form) || (mesh !== 4 && form.edges.byteLength === 0)) return
		const i = j * 20
		this.centre.put(
			f32(block.v, i + 12) + block.origin[0],
			f32(block.v, i + 13) + block.origin[1],
			f32(block.v, i + 14) + block.origin[2]
		)
		const vertices = this.placed(form, block, i)
		forRange(0, form.i.length / 3, triangle => {
			const q = triangle * 3
			corner(this.face.a, vertices, form.i[q] ?? 0)
			corner(this.face.b, vertices, form.i[Number.increment(q)] ?? 0)
			corner(this.face.c, vertices, form.i[q + 2] ?? 0)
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
					if (!isBlockLayer(layer)) {
						const grid = this.layers.get(layer) ?? new Grid(layer.faces)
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
