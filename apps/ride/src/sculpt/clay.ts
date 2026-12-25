// Clay: tapered bones and eggs melted into one skin, a mesh laid over it, brush strokes stuck on top. Runs once here, never on the phone.
import {Buffer} from 'node:buffer'

import {
	Array,
	Effect,
	Filter,
	Function,
	MutableHashMap,
	Number,
	Option,
	Order,
	Predicate,
	Schema,
	Tuple,
	pipe
} from 'effect'

import {lighten} from './lighter.ts'

import {add, at, back, cross, dot, normal, scale, sub, turn} from '#rig/space.ts'
import type {Frame, Vector} from '#rig/space.ts'

// Cube corner offsets in unit cell space, matching the eight grid corner indices.
const CELL_CORNERS: readonly Vector[] = [
	[0, 0, 0],
	[1, 0, 0],
	[0, 1, 0],
	[1, 1, 0],
	[0, 0, 1],
	[1, 0, 1],
	[0, 1, 1],
	[1, 1, 1]
]

// The twelve edges of a cube cell as pairs of corner indices.
const CELL_EDGES: readonly (readonly [number, number])[] = [
	[0, 1],
	[2, 3],
	[4, 5],
	[6, 7],
	[0, 2],
	[1, 3],
	[4, 6],
	[5, 7],
	[0, 4],
	[1, 5],
	[2, 6],
	[3, 7]
]

// Unit interval reused by every rod projection so hot distance loops allocate no range objects.
const UNIT_RANGE = {maximum: 1, minimum: 0} as const

// Identity bone frame for unrigged scenery and missing-bone fallbacks.
export const IDENTITY_FRAME: Frame = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]

export type SculptureName = typeof SculptureName.Type
export const SculptureName = Schema.Literals([
	'antlers',
	'moth',
	'rider',
	'scenery',
	'serpent',
	'stilts',
	'tortoise',
	'totem'
])

export type Box = readonly [lo: Vector, hi: Vector]
export type BoneWeight = readonly [bone: number, weight: number]
export type PlanePoint = readonly [u: number, v: number]
export type SurfaceHit = {readonly n: Vector; readonly p: Vector}
export type Field = {
	readonly box: Box
	readonly distance: (p: Vector) => number
	readonly weights: (p: Vector) => readonly BoneWeight[]
}
export type Sculpture = {readonly name: SculptureName; readonly shapes: Record<string, () => Shape>}

export type RodOptions = {
	readonly bend?: (p: Vector) => number
	readonly cut?: true
	readonly flat?: Vector
	readonly k?: number
	readonly thin?: number
	readonly to?: number
}

export type EggOptions = {readonly cut?: true; readonly k?: number}

export type RodLump = RodOptions & {
	readonly a: Vector
	readonly b: Vector
	readonly bone: number
	readonly kind: 'rod'
	readonly ra: number
	readonly rb: number
}

export type EggLump = EggOptions & {readonly bone: number; readonly c: Vector; readonly kind: 'egg'; readonly r: Vector}

export type Lump = EggLump | RodLump

export type SkinOptions = {
	readonly along?: Vector | ((p: Vector, n: Vector) => Vector)
	readonly bones?: (p: Vector) => readonly BoneWeight[]
	readonly box?: Box
	readonly pick?: (p: Vector, n: Vector) => number
	readonly size?: number
	readonly strokes?: number
	readonly tilt?: number
}

type ShapeBytes = {
	readonly count: number
	readonly i: Buffer
	readonly k: number
	readonly skin: number
	readonly v: Buffer
}

export class SculptError extends Schema.TaggedError<SculptError, {readonly brand: unique symbol}>()('SculptError', {
	cause: Schema.OptionFromOptional(Schema.Defect()).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	message: Schema.String
}) {}

// Growable list backed by a plain array to avoid repeated copies in hot mesh loops.
export class GrowList<T> {
	readonly items: T[] = []
	private size = 0

	add(item: T) {
		this.items[this.size] = item
		this.size += 1
		return Number.decrement(this.size)
	}

	addMany(values: readonly T[]) {
		for (const value of values) this.add(value)
	}

	get length() {
		return this.size
	}

	setAt(index: number, item: T) {
		this.items[index] = item
	}
}

// Insertion-ordered bone weight accumulator matching JS Map key order on ties.
class BoneWeightTable {
	private readonly order = new GrowList<number>()
	private readonly weights = MutableHashMap.empty<number, number>()

	raise(bone: number, value: number) {
		pipe(
			this.weights,
			MutableHashMap.get(bone),
			Option.match({
				onNone: () => {
					this.order.add(bone)
					MutableHashMap.set(this.weights, bone, value)
				},
				onSome: current => {
					MutableHashMap.set(this.weights, bone, Number.max(current, value))
				}
			})
		)
	}

	topTwo() {
		const best = pipe(
			this.order.items,
			Array.map(
				bone =>
					[
						bone,
						pipe(this.weights, MutableHashMap.get(bone), Option.getOrElse(Function.constant(0)))
					] satisfies BoneWeight
			),
			Array.sortWith(pair => pair[1], Order.flip(Order.Number)),
			Array.take(2)
		)
		const sum = Number.sumAll(Array.map(best, pair => pair[1]))
		const total = sum === 0 ? 1 : sum
		return Array.map(best, pair => [pair[0], pair[1] / total] satisfies BoneWeight)
	}
}

// Deduplicates 16-byte packed corners while keeping their first-seen order.
class CornerTable {
	readonly keep = new GrowList<Buffer>()
	readonly map = new GrowList<number>()
	private readonly seen = MutableHashMap.empty<string, number>()

	intern(key: string, slice: Buffer) {
		pipe(
			this.seen,
			MutableHashMap.get(key),
			Option.match({
				onNone: () => {
					const index = this.keep.add(slice)
					MutableHashMap.set(this.seen, key, index)
					this.map.add(index)
				},
				onSome: existing => {
					this.map.add(existing)
				}
			})
		)
	}
}

// Minimal standard Lehmer PRNG for deterministic stroke and rubble placement.
export function rng(seed: number) {
	const state = {value: seed}
	return () => {
		state.value = (state.value * 16_807) % 2_147_483_647
		return state.value / 2_147_483_647
	}
}

function smin(a: number, b: number, k: number) {
	const h = Number.max(k - Math.abs(a - b), 0) / k
	return Number.min(a, b) - h * h * k * 0.25
}

// Tapered capsule between two bone-local points, optionally flattened or bent.
export function rod(bone: number, a: Vector, b: Vector, ra: number, rb = ra, options: RodOptions = {}): RodLump {
	return {a, b, bone, kind: 'rod', ra, rb, ...options}
}

// Ellipsoid in a bone's local space.
export function egg(bone: number, c: Vector, r: Vector, options: EggOptions = {}): EggLump {
	return {bone, c, kind: 'egg', r, ...options}
}

type RodSpan = {readonly a: Vector; readonly b: Vector; readonly to: number}

type SettledLump = {
	readonly bone: number
	readonly box: readonly [center: Vector, radius: number]
	readonly cut: boolean
	readonly d: (p: Vector) => number
	readonly k: number
	readonly span: Option.Option<RodSpan>
}

function settleRod(lump: RodLump, frames: readonly Frame[], defaultK: number) {
	const f = frames[lump.bone] ?? IDENTITY_FRAME
	const target = Predicate.isUndefined(lump.to) ? f : (frames[lump.to] ?? IDENTITY_FRAME)
	const a = at(f, lump.a[0], lump.a[1], lump.a[2])
	const b = at(target, lump.b[0], lump.b[1], lump.b[2])
	const ab = sub(b, a)
	const abSq = dot(ab, ab)
	const lengthSq = abSq === 0 ? 1e-9 : abSq
	const flat = Predicate.isUndefined(lump.flat) ? undefined : turn(f, lump.flat[0], lump.flat[1], lump.flat[2])
	const side = Predicate.isUndefined(flat) ? undefined : normal(add(flat, ab, -dot(flat, ab) / lengthSq))
	const inv = Predicate.isUndefined(lump.bend) ? undefined : back(f)
	return {
		bone: lump.bone,
		box: Tuple.make(scale(add(a, b), 0.5), Math.hypot(ab[0], ab[1], ab[2]) / 2 + Number.max(lump.ra, lump.rb)),
		cut: lump.cut === true,
		d: p => {
			const offset = sub(p, a)
			const shifted =
				Predicate.isNotUndefined(inv) && Predicate.isNotUndefined(flat) && Predicate.isNotUndefined(lump.bend)
					? add(offset, flat, -lump.bend(at(inv, p[0], p[1], p[2])))
					: offset
			const t = Number.clamp(dot(shifted, ab) / lengthSq, UNIT_RANGE)
			const q = sub(shifted, scale(ab, t))
			const r = lump.ra + (lump.rb - lump.ra) * t
			if (Predicate.isUndefined(side)) return Math.hypot(q[0], q[1], q[2]) - r
			const h = r / (lump.thin ?? 1)
			const up = dot(q, side)
			const planar = add(q, side, -up)
			return Math.hypot(Number.max(0, Math.hypot(planar[0], planar[1], planar[2]) - r + h), up) - h
		},
		k: lump.k ?? defaultK,
		span: Predicate.isUndefined(lump.to) ? Option.none() : Option.some({a: lump.a, b: lump.b, to: lump.to})
	} satisfies SettledLump
}

// Put a lump into rest pose space with its signed-distance function and bounding sphere.
function settle(lump: Lump, frames: readonly Frame[], defaultK: number) {
	if (lump.kind === 'rod') return settleRod(lump, frames, defaultK)
	const f = frames[lump.bone] ?? IDENTITY_FRAME
	const inv = back(f)
	const rx = lump.r[0]
	const ry = lump.r[1]
	const rz = lump.r[2]
	const minRadius = pipe(rx, Number.min(ry), Number.min(rz))
	const maxRadius = pipe(rx, Number.max(ry), Number.max(rz))
	return {
		bone: lump.bone,
		box: Tuple.make(at(f, lump.c[0], lump.c[1], lump.c[2]), maxRadius),
		cut: lump.cut === true,
		d: p => {
			const q = sub(at(inv, p[0], p[1], p[2]), lump.c)
			const k0 = Math.hypot(q[0] / rx, q[1] / ry, q[2] / rz)
			const k1 = Math.hypot(q[0] / rx ** 2, q[1] / ry ** 2, q[2] / rz ** 2)
			return k1 < 1e-6 ? -minRadius : (k0 * Number.decrement(k0)) / k1
		},
		k: lump.k ?? defaultK,
		span: Option.none()
	} satisfies SettledLump
}

// Melted signed-distance field, bone skinning weights, and bounding box for a set of lumps.
export function field(lumps: readonly Lump[], frames: readonly Frame[], k: number): Field {
	const [cut, solid] = pipe(
		lumps,
		Array.map(lump => settle(lump, frames, k)),
		Array.partition(Filter.fromPredicate(item => item.cut))
	)
	return {
		box: Array.reduce(
			solid,
			[
				[1e9, 1e9, 1e9],
				[-1e9, -1e9, -1e9]
			] satisfies Box,
			(bounds, s) => {
				const c = s.box[0]
				const r = s.box[1]
				return [
					[Number.min(bounds[0][0], c[0] - r), Number.min(bounds[0][1], c[1] - r), Number.min(bounds[0][2], c[2] - r)],
					[Number.max(bounds[1][0], c[0] + r), Number.max(bounds[1][1], c[1] + r), Number.max(bounds[1][2], c[2] + r)]
				] satisfies Box
			}
		),
		distance: p => {
			const state = {d: 1e9}
			for (const s of solid) state.d = smin(state.d, s.d(p), s.k)
			for (const s of cut) state.d = -smin(-state.d, s.d(p), s.k)
			return state.d
		},
		weights: p => {
			const table = new BoneWeightTable()
			for (const s of solid) {
				const v = Math.exp(-Number.max(0, s.d(p)) / (k * 0.45 + 1e-3))
				Option.match(s.span, {
					onNone: () => {
						table.raise(s.bone, v)
					},
					onSome: span => {
						const boneInv = back(frames[s.bone] ?? IDENTITY_FRAME)
						const q = at(boneInv, p[0], p[1], p[2])
						const end = at(frames[span.to] ?? IDENTITY_FRAME, span.b[0], span.b[1], span.b[2])
						const delta = at(boneInv, end[0], end[1], end[2])[1] - span.a[1]
						const u = Number.clamp((q[1] - span.a[1]) / (delta === 0 ? 1 : delta), UNIT_RANGE)
						table.raise(s.bone, v * (1 - u))
						table.raise(span.to, v * u)
					}
				})
			}
			return table.topTwo()
		}
	}
}

// Sample the distance field on a 3D grid, skipping cells guaranteed to stay far from the surface.
function sampleGrid(
	distance: (p: Vector) => number,
	lo: Vector,
	dims: readonly [nx: number, ny: number, nz: number],
	cell: number
) {
	const [nx, ny, nz] = dims
	const grid = new Float32Array(nx * ny * nz)
	const cur = {i: 0, x: 0, y: 0, z: 0}
	while (cur.z < nz) {
		cur.y = 0
		while (cur.y < ny) {
			cur.x = 0
			while (cur.x < nx) {
				const d = distance([lo[0] + cur.x * cell, lo[1] + cur.y * cell, lo[2] + cur.z * cell])
				grid[cur.i] = d
				cur.i += 1
				cur.x += 1
				const skip = {left: Number.decrement(Math.floor(Math.abs(d) / cell / 1.8))}
				while (skip.left > 0 && cur.x < nx) {
					grid[cur.i] = d
					cur.i += 1
					cur.x += 1
					skip.left -= 1
				}
			}
			cur.y += 1
		}
		cur.z += 1
	}
	return grid
}

// Accumulates surface-nets vertices and cell ids without allocating per-cell Options.
class SurfaceGrid {
	readonly ids: Int32Array
	readonly points = new GrowList<Vector>()
	private readonly cell: number
	private readonly grid: Float32Array
	private readonly lo: Vector
	private readonly offsets: readonly number[]

	constructor(grid: Float32Array, lo: Vector, cell: number, sy: number, sz: number) {
		this.grid = grid
		this.lo = lo
		this.cell = cell
		this.ids = new Int32Array(grid.length)
		this.offsets = [0, 1, sy, Number.increment(sy), sz, Number.increment(sz), sy + sz, Number.increment(sy + sz)]
	}

	// Whether the surface goes through this cell: some of its corners are inside, some outside.
	private isCut(index: number) {
		const signs = {neg: 0}
		for (const off of this.offsets) {
			if ((this.grid[index + off] ?? 0) < 0) signs.neg += 1
		}
		return signs.neg > 0 && signs.neg < 8
	}

	visitCell(index: number, x: number, y: number, z: number) {
		if (!this.isCut(index)) return
		const acc = {a: 0, b: 0, c: 0, w: 0}
		for (const edge of CELL_EDGES) {
			const u = edge[0]
			const v = edge[1]
			const gu = this.grid[index + (this.offsets[u] ?? 0)] ?? 0
			const gv = this.grid[index + (this.offsets[v] ?? 0)] ?? 0
			if (gu < 0 !== gv < 0) {
				const t = gu / (gu - gv)
				const cu = CELL_CORNERS[u] ?? [0, 0, 0]
				const cv = CELL_CORNERS[v] ?? [0, 0, 0]
				acc.a += cu[0] + (cv[0] - cu[0]) * t
				acc.b += cu[1] + (cv[1] - cu[1]) * t
				acc.c += cu[2] + (cv[2] - cu[2]) * t
				acc.w += 1
			}
		}
		this.ids[index] = Number.increment(
			this.points.add([
				this.lo[0] + (x + acc.a / acc.w) * this.cell,
				this.lo[1] + (y + acc.b / acc.w) * this.cell,
				this.lo[2] + (z + acc.c / acc.w) * this.cell
			])
		)
	}
}

// Place one surface vertex inside every sign-changing grid cell by averaging edge crossings.
function extractVertices(
	grid: Float32Array,
	lo: Vector,
	dims: readonly [nx: number, ny: number, nz: number],
	cell: number
) {
	const [nx, ny, nz] = dims
	const sy = nx
	const sz = nx * ny
	const surface = new SurfaceGrid(grid, lo, cell, sy, sz)
	const cur = {x: 0, y: 0, z: 0}
	while (cur.z < Number.decrement(nz)) {
		cur.y = 0
		while (cur.y < Number.decrement(ny)) {
			cur.x = 0
			while (cur.x < Number.decrement(nx)) {
				surface.visitCell(cur.x + cur.y * sy + cur.z * sz, cur.x, cur.y, cur.z)
				cur.x += 1
			}
			cur.y += 1
		}
		cur.z += 1
	}
	return {ids: surface.ids, points: surface.points.items}
}

function addAxisQuad(
	grid: Float32Array,
	ids: Int32Array,
	index: number,
	axis: readonly [step: number, u: number, v: number],
	triangles: GrowList<number>
) {
	const inside = (grid[index] ?? 0) < 0
	if (inside === (grid[index + axis[0]] ?? 0) < 0) return
	const q0 = ids[index] ?? 0
	const q1 = ids[index - axis[1]] ?? 0
	const q2 = ids[index - axis[1] - axis[2]] ?? 0
	const q3 = ids[index - axis[2]] ?? 0
	if (q0 === 0 || q1 === 0 || q2 === 0 || q3 === 0) return
	const i0 = Number.decrement(q0)
	const i1 = Number.decrement(q1)
	const i2 = Number.decrement(q2)
	const i3 = Number.decrement(q3)
	if (inside) triangles.addMany([i0, i1, i2, i0, i2, i3])
	else triangles.addMany([i0, i2, i1, i0, i3, i2])
}

// Stitch dual quads across sign-changing grid edges into triangles.
function stitchTriangles(grid: Float32Array, ids: Int32Array, dims: readonly [nx: number, ny: number, nz: number]) {
	const [nx, ny, nz] = dims
	const sy = nx
	const sz = nx * ny
	const axes: readonly (readonly [step: number, u: number, v: number])[] = [
		[1, sy, sz],
		[sy, sz, 1],
		[sz, 1, sy]
	]
	const triangles = new GrowList<number>()
	const cur = {x: 1, y: 1, z: 1}
	while (cur.z < Number.decrement(nz)) {
		cur.y = 1
		while (cur.y < Number.decrement(ny)) {
			cur.x = 1
			while (cur.x < Number.decrement(nx)) {
				const i = cur.x + cur.y * sy + cur.z * sz
				for (const axis of axes) addAxisQuad(grid, ids, i, axis, triangles)
				cur.x += 1
			}
			cur.y += 1
		}
		cur.z += 1
	}
	return triangles.items
}

// Surface-nets mesh extraction over a signed-distance field: { I, N, P }.
export function net(target: Field, cell: number, options: {readonly box?: Box} = {}) {
	const raw = options.box ?? target.box
	const pad = cell * 2.5
	const lo: Vector = [raw[0][0] - pad, raw[0][1] - pad, raw[0][2] - pad]
	const dims = [
		Number.increment(Math.ceil((raw[1][0] + pad - lo[0]) / cell)),
		Number.increment(Math.ceil((raw[1][1] + pad - lo[1]) / cell)),
		Number.increment(Math.ceil((raw[1][2] + pad - lo[2]) / cell))
	] as const
	const grid = sampleGrid(target.distance, lo, dims, cell)
	const extracted = extractVertices(grid, lo, dims, cell)
	const I = stitchTriangles(grid, extracted.ids, dims)
	const e = cell * 0.7
	return {
		I,
		N: Array.map(extracted.points, p =>
			normal([
				target.distance([p[0] + e, p[1], p[2]]) - target.distance([p[0] - e, p[1], p[2]]),
				target.distance([p[0], p[1] + e, p[2]]) - target.distance([p[0], p[1] - e, p[2]]),
				target.distance([p[0], p[1], p[2] + e]) - target.distance([p[0], p[1], p[2] - e])
			])
		),
		P: extracted.points
	}
}

// Cumulative triangle areas for area-weighted random stroke sampling.
function cumulativeAreas(points: readonly Vector[], indices: readonly number[]) {
	const areas = new GrowList<number>()
	const cur = {i: 0, total: 0}
	while (cur.i < indices.length) {
		const p0 = points[indices[cur.i] ?? 0] ?? [0, 0, 0]
		const p1 = points[indices[Number.increment(cur.i)] ?? 0] ?? [0, 0, 0]
		const p2 = points[indices[cur.i + 2] ?? 0] ?? [0, 0, 0]
		const crossed = cross(sub(p1, p0), sub(p2, p0))
		cur.total += Math.hypot(crossed[0], crossed[1], crossed[2]) / 2
		areas.add(cur.total)
		cur.i += 3
	}
	return {areas: areas.items, total: cur.total}
}

function pickTriangle(areas: readonly number[], target: number) {
	const range = {hi: Number.decrement(areas.length), lo: 0}
	while (range.lo < range.hi) {
		const mid = Math.floor((range.lo + range.hi) / 2)
		if ((areas[mid] ?? 0) < target) range.lo = Number.increment(mid)
		else range.hi = mid
	}
	return range.lo
}

function packCorners(
	points: readonly Vector[],
	normals: readonly Vector[],
	colours: readonly number[],
	bones: readonly (readonly BoneWeight[])[],
	k: number
) {
	const packed = Buffer.alloc(points.length * 16)
	const cur = {idx: 0}
	while (cur.idx < points.length) {
		const o = cur.idx * 16
		const pt = points[cur.idx] ?? [0, 0, 0]
		packed.writeInt16LE(Number.round(pt[0] * k, 0), o)
		packed.writeInt16LE(Number.round(pt[1] * k, 0), o + 2)
		packed.writeInt16LE(Number.round(pt[2] * k, 0), o + 4)
		const weights = bones[cur.idx] ?? []
		const w0 = weights[0] ?? ([0, 0] satisfies BoneWeight)
		const w1 = weights[1] ?? ([0, 0] satisfies BoneWeight)
		packed.writeUInt8(w0[0], o + 6)
		packed.writeUInt8(w1[0], o + 7)
		const norm = normals[cur.idx] ?? [0, 0, 0]
		packed.writeInt8(Number.round((Math.abs(norm[0]) < Infinity ? norm[0] : 0) * 127, 0), o + 8)
		packed.writeInt8(Number.round((Math.abs(norm[1]) < Infinity ? norm[1] : 0) * 127, 0), o + 9)
		packed.writeInt8(Number.round((Math.abs(norm[2]) < Infinity ? norm[2] : 0) * 127, 0), o + 10)
		packed.writeUInt8(colours[cur.idx] ?? 0, o + 11)
		const weightByte = Number.round(w0[1] * 255, 0)
		// The rest pulls the second bone. The last three bytes are for lighter.ts.
		packed.writeUInt8(weightByte, o + 12)
		cur.idx += 1
	}
	const table = new CornerTable()
	const dedup = {idx: 0}
	while (dedup.idx < points.length) {
		const start = dedup.idx * 16
		table.intern(packed.toString('latin1', start, start + 16), packed.subarray(start, start + 16))
		dedup.idx += 1
	}
	return table
}

function collectTriangles(skinIndices: readonly number[], overlayIndices: readonly number[], remap: readonly number[]) {
	const remapped = Array.map([...skinIndices, ...overlayIndices], index => remap[index] ?? 0)
	const triangles = new GrowList<number>()
	const split = {idx: 0, skin: 0}
	while (split.idx < remapped.length) {
		if (split.idx === skinIndices.length) split.skin = triangles.length
		const t0 = remapped[split.idx] ?? 0
		const t1 = remapped[Number.increment(split.idx)] ?? 0
		const t2 = remapped[split.idx + 2] ?? 0
		if (t0 !== t1 && t0 !== t2 && t1 !== t2) triangles.addMany([t0, t1, t2])
		split.idx += 3
	}
	return {skin: Array.isReadonlyArrayEmpty(overlayIndices) ? triangles.length : split.skin, triangles: triangles.items}
}

// The middle of one triangle.
function middle(mesh: {readonly I: readonly number[]; readonly P: readonly Vector[]}, tri: number) {
	const pa = mesh.P[mesh.I[tri * 3] ?? 0] ?? [0, 0, 0]
	const pb = mesh.P[mesh.I[Number.increment(tri * 3)] ?? 0] ?? [0, 0, 0]
	const pc = mesh.P[mesh.I[tri * 3 + 2] ?? 0] ?? [0, 0, 0]
	return scale(add(add(pa, pb), pc), 1 / 3)
}

// ---- a shape is a list of corners and triangles, sixteen bytes a corner
export class Shape {
	// Which bone each piece of it hangs on, and four numbers a piece: its place and its size.
	bones: Option.Option<readonly number[]> = Option.none()
	centres: Option.Option<readonly number[]> = Option.none()
	readonly name: string
	readonly rnd: () => number
	private readonly b = new GrowList<readonly BoneWeight[]>()
	private readonly c = new GrowList<number>()
	private readonly i = new GrowList<number>()
	private readonly j = new GrowList<number>()
	private readonly n = new GrowList<Vector>()
	private readonly p = new GrowList<Vector>()

	constructor(name: string, seed = 7) {
		this.name = name
		this.rnd = rng(seed)
	}

	get vertexCount() {
		return this.p.length
	}

	corner(p: Vector, n: Vector, c: number, b: readonly BoneWeight[]) {
		this.n.add(n)
		this.c.add(c)
		this.b.add(b)
		return this.p.add(p)
	}

	// Shift vertices from `start` to the end around their centroid and return the centroid and bounding radius.
	recenterFrom(start: number) {
		const count = this.p.length - start
		const sum = {x: 0, y: 0, z: 0}
		const scan = {idx: start}
		while (scan.idx < this.p.length) {
			const pt = this.p.items[scan.idx] ?? [0, 0, 0]
			sum.x += pt[0]
			sum.y += pt[1]
			sum.z += pt[2]
			scan.idx += 1
		}
		const inv = 1 / (count === 0 ? 1 : count)
		const mean: Vector = [sum.x * inv, sum.y * inv, sum.z * inv]
		const spread = {idx: start, radius: 0.05}
		while (spread.idx < this.p.length) {
			const pt = this.p.items[spread.idx] ?? [0, 0, 0]
			const shifted = sub(pt, mean)
			this.p.setAt(spread.idx, shifted)
			spread.radius = Number.max(spread.radius, Math.hypot(shifted[0], shifted[1], shifted[2]) * 0.62)
			spread.idx += 1
		}
		return {mean, radius: spread.radius}
	}

	// A skin in one colour, with `strokes` bristle strokes per square unit lying on it like shingles.
	skin(target: Field, cell: number, colour: number, options: SkinOptions = {}) {
		const mesh = net(target, cell, Predicate.isUndefined(options.box) ? {} : {box: options.box})
		const offset = this.p.length
		const weigh = options.bones ?? target.weights
		for (const idx of Array.makeBy(mesh.P.length, Function.identity)) {
			const point = mesh.P[idx] ?? [0, 0, 0]
			const norm = mesh.N[idx] ?? [0, 0, 0]
			this.corner(point, norm, Predicate.isUndefined(options.pick) ? colour : options.pick(point, norm), weigh(point))
		}
		for (const index of mesh.I) this.i.add(offset + index)
		const strokes = options.strokes ?? 0
		if (strokes > 0) this.scatterStrokes(mesh, colour, weigh, options, strokes)
		return this
	}

	private scatterStrokes(
		mesh: {readonly I: readonly number[]; readonly N: readonly Vector[]; readonly P: readonly Vector[]},
		colour: number,
		weigh: (p: Vector) => readonly BoneWeight[],
		options: SkinOptions,
		strokes: number
	) {
		const size = options.size ?? 0.1
		const tilt = options.tilt ?? 0.25
		const along = options.along ?? ([0, -1, 0] satisfies Vector)
		const surface = cumulativeAreas(mesh.P, mesh.I)
		const count = {left: Number.round(surface.total * strokes, 0)}
		while (count.left > 0) {
			const tri = pickTriangle(surface.areas, this.rnd() * surface.total)
			const p = middle(mesh, tri)
			const n = mesh.N[mesh.I[tri * 3] ?? 0] ?? [0, 0, 0]
			this.stroke({
				along: Predicate.isFunction(along) ? along(p, n) : along,
				bones: weigh(p),
				colour: Predicate.isUndefined(options.pick) ? colour : options.pick(p, n),
				lanes: 3,
				n,
				p,
				size: size * (0.7 + this.rnd() * 0.7),
				tilt
			})
			count.left -= 1
		}
	}

	private stroke(input: {
		readonly along: Vector
		readonly bones: readonly BoneWeight[]
		readonly colour: number
		readonly lanes: number
		readonly n: Vector
		readonly p: Vector
		readonly size: number
		readonly tilt: number
	}) {
		const projected = sub(input.along, scale(input.n, dot(input.along, input.n)))
		const baseDir =
			Math.hypot(projected[0], projected[1], projected[2]) < 0.05 ? cross(input.n, [0.3, 0.2, 0.9]) : projected
		const d = normal(add(normal(baseDir), [this.rnd() - 0.5, this.rnd() - 0.5, this.rnd() - 0.5], 0.5))
		const w = normal(cross(input.n, d))
		const up = normal(add(d, input.n, input.tilt))
		const q = add(input.p, input.n, -input.size * input.tilt * 0.25)
		const wide = input.size * 0.42
		const lane = {index: 0}
		while (lane.index < input.lanes) {
			const u0 = (lane.index / input.lanes - 0.5) * 2
			const u1 = (Number.increment(lane.index) / input.lanes - 0.5) * 2
			const a = -0.5 - this.rnd() * 0.35
			const b = 0.55 + this.rnd() * 0.6
			const c0 = this.corner(add(add(q, up, a * input.size), w, u0 * wide), input.n, input.colour, input.bones)
			const c1 = this.corner(add(add(q, up, a * input.size), w, u1 * wide), input.n, input.colour, input.bones)
			const c2 = this.corner(
				add(add(q, up, (b - this.rnd() * 0.2) * input.size), w, u0 * 0.8 * wide),
				input.n,
				input.colour,
				input.bones
			)
			const c3 = this.corner(
				add(add(q, up, (b - this.rnd() * 0.2) * input.size), w, u1 * 0.8 * wide),
				input.n,
				input.colour,
				input.bones
			)
			this.j.addMany([c0, c1, c2, c1, c3, c2])
			lane.index += 1
		}
	}

	// After every skin, so that a look without loose strokes finds it. A flat painted shape laid on a skin: points are u, v on a plane, `cast` finds the skin.
	paint(
		points: readonly PlanePoint[],
		colour: number,
		cast: (u: number, v: number) => SurfaceHit,
		bones: readonly BoneWeight[],
		lift: number
	) {
		const center = Array.reduce(points, [0, 0] satisfies PlanePoint, (acc, pt) =>
			Tuple.make(acc[0] + pt[0] / points.length, acc[1] + pt[1] / points.length)
		)
		const mid = cast(center[0], center[1])
		const m = this.corner(add(mid.p, mid.n, lift), mid.n, colour, bones)
		const ring = Array.map(points, pt => {
			const hit = cast(pt[0], pt[1])
			return this.corner(add(hit.p, hit.n, lift), hit.n, colour, bones)
		})
		for (const idx of Array.makeBy(ring.length, Function.identity)) {
			const a = ring[idx] ?? 0
			const next = ring[Number.increment(idx) % ring.length] ?? 0
			this.j.addMany([m, a, next])
		}
		return this
	}

	// Pack vertices into 16-byte records, deduplicate identical corners, and drop degenerate triangles.
	bytes() {
		const k =
			32_000 /
			pipe(
				this.p.items,
				Array.map(pt => pipe(Math.abs(pt[0]), Number.max(Math.abs(pt[1])), Number.max(Math.abs(pt[2])))),
				Array.prepend(0),
				Array.max(Order.Number)
			)
		const table = packCorners(this.p.items, this.n.items, this.c.items, this.b.items, k)
		const mesh = collectTriangles(this.i.items, this.j.items, table.map.items)
		if (table.keep.length > 65_535) {
			return Effect.fail(SculptError.make({message: `${this.name}: ${table.keep.length} corners`}))
		}
		const corners = Buffer.concat(table.keep.items)
		lighten(corners, mesh.triangles, mesh.skin, 1 / k)
		return Effect.succeed({
			count: mesh.triangles.length,
			i: Buffer.from(Uint16Array.from(mesh.triangles).buffer),
			k: 1 / k,
			skin: mesh.skin,
			v: corners
		} satisfies ShapeBytes)
	}
}
