// One book of corners. In a combined draw the low half of an index points
// into the book and the high half names a piece (plus one). A zero high
// half leaves the shader free to read a complete instanced run instead.
import {Array, Number, Option, Predicate, pipe} from 'effect'

import {FIRST_WORD} from './pack.ts'
import type {ResidentBlock, StreamStats} from './streams.ts'

import {atNum, forRange} from '#rules/math.ts'

// One index for each corner of 400,000 triangles.
const CORNERS = 1_200_000
// Leave a long run instanced instead of copying all its indices.
const LONG = 12_000

export type GpuShape = {
	readonly base: number
	readonly coarse: number
	readonly count: number
	readonly edge: Option.Option<GPUBindGroup>
	readonly edges: Float32Array<ArrayBuffer>
	readonly faces: Uint16Array
	readonly i: GPUBuffer
	readonly n: number
	readonly source: Float32Array
}
type Row = {readonly begin: number; readonly count: number; readonly shape: GpuShape}
type Batch = {readonly program: GPURenderPipeline; readonly rows: Row[]}
export type BallTest = (x: number, y: number, z: number, r: number) => boolean
export type MapView = {readonly least: number; readonly sees: BallTest; readonly square: boolean}

// Exactly half of a closed cube is front-facing, except from inside it.
export function boxMasks(shape: GpuShape) {
	return Array.makeBy(8, mask => {
		function s(bit: number) {
			return Math.floor(mask / bit) % 2 === 1 ? 1 : -1
		}
		const corners = Array.flatMap(Array.range(0, 11), tri => {
			const j = 3 * tri
			const first = atNum(shape.faces, j)
			const p = 8 * first + 3
			return s(1) * atNum(shape.source, p) +
				s(2) * atNum(shape.source, Number.increment(p)) +
				s(4) * atNum(shape.source, p + 2) >
				0.5
				? [first, atNum(shape.faces, Number.increment(j)), atNum(shape.faces, j + 2)]
				: []
		})
		return corners.length === 18 ? Uint16Array.from(corners) : shape.faces
	})
}

// Which three sides of the box can face this eye? Dual axes, since a
// sloping pier or step does not necessarily have perpendicular sides.
function octant(v: Float32Array, o: number, x: number, y: number, z: number) {
	const a = atNum(v, o)
	const d = atNum(v, Number.increment(o))
	const g = atNum(v, o + 2)
	const c = atNum(v, o + 4)
	const e = atNum(v, o + 5)
	const h = atNum(v, o + 6)
	const f = atNum(v, o + 8)
	const i = atNum(v, o + 9)
	const k = atNum(v, o + 10)
	const nx = e * k - h * i
	const ny = h * f - c * k
	const nz = c * i - e * f
	if (a * nx + d * ny + g * nz < 1e-8) return -1
	const u = x * nx + y * ny + z * nz
	const t = x * (i * g - k * d) + y * (k * a - f * g) + z * (f * d - i * a)
	const w = x * (d * h - g * e) + y * (g * c - a * h) + z * (a * e - d * c)
	return (u > 0 ? 1 : 0) + (t > 0 ? 2 : 0) + (w > 0 ? 4 : 0)
}

export function patch(x: number, y: number, z: number, size: number, height: number): BallTest {
	return (a, b, c, r) => Math.abs(a - x) < size + r && Math.abs(c - z) < size + r && Math.abs(b - y) < height + r
}

export function sunlight(m: Float32Array): BallTest {
	return (x, y, z, r) => {
		const limit = 1 + r / 29
		return (
			Math.abs(atNum(m, 0) * x + atNum(m, 4) * y + atNum(m, 8) * z + atNum(m, 12)) < limit &&
			Math.abs(atNum(m, 1) * x + atNum(m, 5) * y + atNum(m, 9) * z + atNum(m, 13)) < limit
		)
	}
}

function inCone(u: number, v: number, w: number, r: number) {
	return u > -r && Math.abs(v) - u < 1.42 * r && Math.abs(w) - u < 1.42 * r
}

export function lantern(frame: Float32Array, lamp: number, face: number): BallTest {
	const start = 84 + lamp * 4
	const side = Math.floor(face / 2)
	const way = face % 2 === 0 ? 1 : -1
	return (a, b, c, r) => {
		const x = a - atNum(frame, start)
		const y = b - atNum(frame, Number.increment(start))
		const z = c - atNum(frame, start + 2)
		if (x * x + y * y + z * z >= (7 + r) ** 2) return false
		if (side === 0) return inCone(x * way, y, z, r)
		return side === 1 ? inCone(y * way, z, x, r) : inCone(z * way, x, y, r)
	}
}

export class Faces {
	readonly sun = new Float32Array(16)
	private readonly combined = new Uint32Array(CORNERS)
	private written = 0
	private readonly buffer: GPUBuffer
	private readonly frame: Float32Array
	private readonly masks: readonly Uint16Array[]
	private readonly shapes: readonly GpuShape[]
	private readonly stats: StreamStats
	private groups = Array.empty<Batch>()
	constructor(
		frame: Float32Array,
		shapes: readonly GpuShape[],
		stats: StreamStats,
		masks: readonly Uint16Array[],
		make: (usage: number, bytes: number) => GPUBuffer
	) {
		this.frame = frame
		this.shapes = shapes
		this.stats = stats
		this.buffer = make(GPUBufferUsage.INDEX, this.combined.byteLength)
		this.masks = masks
	}
	add(program: GPURenderPipeline, shape: GpuShape, count: number, begin: number) {
		if (count < 1) return
		const batch = pipe(
			this.groups,
			Array.findFirst(group => group.program === program),
			Option.getOrElse(() => {
				const empty = {program, rows: Array.empty<Row>()}
				this.groups[this.groups.length] = empty
				return empty
			})
		)
		batch.rows[batch.rows.length] = {begin, count, shape}
	}
	private sides(b: ResidentBlock, id: number, phase: number, all: Uint16Array) {
		const o = id * 20
		const material = atNum(b.v, o + 3)
		if (atNum(b.regions.big, id) === 0 || material === 45 || material === 41) return all
		const sun = phase === 1
		const eyeY = phase === 5 ? -2 * atNum(this.frame, 159) - atNum(this.frame, 49) : atNum(this.frame, 49)
		const x = sun ? -atNum(this.sun, 2) : atNum(this.frame, 48) - b.origin[0] - atNum(b.v, o + 12)
		const y = sun ? -atNum(this.sun, 6) : eyeY - b.origin[1] - atNum(b.v, o + 13)
		const z = sun ? -atNum(this.sun, 10) : atNum(this.frame, 50) - b.origin[2] - atNum(b.v, o + 14)
		if (!sun && x * x + y * y + z * z < 1.6) return all
		return this.masks[octant(b.v, o, x, y, z)] ?? all
	}
	private write(id: number, shape: GpuShape, indices: Uint16Array) {
		const high = Number.increment(id) * 65_536 + shape.base
		for (const index of indices) {
			this.combined[this.written] = high + index
			this.written = Number.increment(this.written)
		}
	}
	private flush(pass: GPURenderPassEncoder, head: number, face: number) {
		if (this.written === head) return
		pass.setIndexBuffer(this.buffer, 'uint32')
		pass.drawIndexed(this.written - head, 1, head, 0, face)
		this.stats.drew(1, (this.written - head) / 3)
	}
	draw(pass: GPURenderPassEncoder, b: ResidentBlock, phase: number, leaves: GPURenderPipeline) {
		for (const group of this.groups) {
			pass.setPipeline(group.program)
			const head = {at: this.written}
			const faces = (phase === 0 && group.program !== leaves) || (phase === 5 && atNum(this.frame, 157) > 0.9999)
			for (const row of group.rows) {
				const shape: GpuShape = row.shape
				const n = shape.n * row.count
				const box = faces && shape === this.shapes[0]
				if ((!box && (group.rows.length === 1 || n > LONG)) || this.written + n > this.combined.length) {
					this.flush(pass, head.at, 0)
					head.at = this.written
					pass.setIndexBuffer(shape.i, 'uint16')
					pass.drawIndexed(shape.n, row.count, 0, shape.base, row.begin)
					this.stats.drew(1, n / 3)
				} else {
					const start = row.begin - FIRST_WORD
					forRange(start, start + row.count, j => {
						const id = atNum(b.drawOrder.words, j)
						this.write(id, shape, box ? this.sides(b, id, phase, shape.faces) : shape.faces)
					})
				}
			}
			this.flush(pass, head.at, 0)
		}
		this.groups.length = 0
	}
	private pick(b: ResidentBlock, view: MapView, id: number, phase: number) {
		const q: ResidentBlock['regions'] = b.regions
		const size = atNum(q.big, id)
		if (size < view.least && (phase !== 8 || size > 0)) return
		const p = id * 4
		const mesh = q.slots[atNum(q.meta, p)]?.mesh
		if (Predicate.isUndefined(mesh) || mesh === 23 || (view.square && mesh !== 0 && mesh !== 4)) return
		const form = phase === 8 ? (this.shapes[mesh]?.coarse ?? mesh) : 0
		const shape = this.shapes[view.square ? mesh : form]
		if (Predicate.isUndefined(shape)) return
		if (
			!view.sees(
				atNum(q.rays, p) + b.origin[0],
				atNum(q.rays, Number.increment(p)) + b.origin[1],
				atNum(q.rays, p + 2) + b.origin[2],
				atNum(q.rays, p + 3)
			)
		) {
			return
		}
		this.write(
			id,
			shape,
			phase === 1 || (phase === 8 && form === 0) ? this.sides(b, id, phase, shape.faces) : shape.faces
		)
	}
	project(pass: GPURenderPassEncoder, b: ResidentBlock, view: MapView, phase: number, code = 0, part = -1) {
		const start = this.written
		for (const bin of b.regions.bins) {
			if (view.sees(bin.x + b.origin[0], bin.y + b.origin[1], bin.z + b.origin[2], bin.side)) {
				for (const id of bin.ids) if (part < 0 || id % 4 === part) this.pick(b, view, id, phase)
			}
		}
		this.flush(pass, start, code)
	}
	upload(queue: GPUQueue) {
		if (this.written > 0) queue.writeBuffer(this.buffer, 0, this.combined, 0, this.written)
		this.written = 0
	}
}
