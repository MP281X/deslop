// WebGL2 geometry collectors (Solid, Lines) and procedural court/city/meadow builder driven from PlaceSpec.site.
import {Array, Function, MutableRef, Number, Option, Order, Predicate, Tuple} from 'effect'

import type {SitePiece} from '#places/place.ts'
import {add, clamp, cross, dot, lerp, rng, smooth, sub, unit} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const UP_REF: Vec3 = [0.31, 0.2, 0.93]
const AXES_3 = [0, 1, 2] as const
const SIGNS_2 = [-1, 1] as const
const BITS_2 = [0, 1] as const

const AO_DIRS: readonly Vec3[] = Array.makeBy(12, i => {
	const y = (i + 0.5) / 12
	const r = Math.sqrt(1 - y * y)
	const a = i * 2.39996
	return Tuple.make(Math.cos(a) * r, y, Math.sin(a) * r)
})

type Frame3 = readonly [Vec3, Vec3, Vec3]

function turnBy(b: Frame3, v: Vec3) {
	return Tuple.make(
		b[0][0] * v[0] + b[1][0] * v[1] + b[2][0] * v[2],
		b[0][1] * v[0] + b[1][1] * v[1] + b[2][1] * v[2],
		b[0][2] * v[0] + b[1][2] * v[1] + b[2][2] * v[2]
	) satisfies Vec3
}

function hash(n: number) {
	const x = Math.sin(n * 127.1 + 11.7) * 43_758.5453
	return x - Math.floor(x)
}

function noise1(x: number, s = 0) {
	const i = Math.floor(x)
	const f = x - i
	return Number.decrement(lerp(hash(i + s * 57), hash(Number.increment(i) + s * 57), f * f * (3 - 2 * f)) * 2)
}

function nextCapacity(current: number, needed: number): number {
	return current >= needed ? current : nextCapacity(current * 2, needed)
}

function growF32(arr: Float32Array<ArrayBuffer>, needed: number) {
	if (needed <= arr.length) return arr
	const next = new Float32Array(nextCapacity(Number.max(64, arr.length), needed))
	next.set(arr)
	return next
}

function growU32(arr: Uint32Array<ArrayBuffer>, needed: number) {
	if (needed <= arr.length) return arr
	const next = new Uint32Array(nextCapacity(Number.max(64, arr.length), needed))
	next.set(arr)
	return next
}

function f32(arr: Float32Array<ArrayBuffer>, index: number) {
	return arr[index] ?? 0
}

function vecAt(v: Vec3, axis: number) {
	if (axis === 0) return v[0]
	return axis === 1 ? v[1] : v[2]
}

export type MeshAttr = readonly [Float32Array<ArrayBuffer>, number, number]

export abstract class IndexedMesh {
	readonly dynamic: boolean
	I: Uint32Array<ArrayBuffer>
	n = 0
	i = 0

	private vao: Option.Option<WebGLVertexArrayObject> = Option.none()
	private bufs: Option.Option<readonly WebGLBuffer[]> = Option.none()
	private ibo: Option.Option<WebGLBuffer> = Option.none()
	private gl: Option.Option<WebGL2RenderingContext> = Option.none()
	protected gpuAttrs: readonly MeshAttr[] = []

	constructor(cap: number, indexFactor: number) {
		this.dynamic = cap > 0
		const initial = cap > 0 ? cap : 4096
		this.I = new Uint32Array(initial * indexFactor)
	}

	clear() {
		this.n = 0
		this.i = 0
	}

	attach(gl: WebGL2RenderingContext) {
		this.gl = Option.some(gl)
		const vao = gl.createVertexArray()
		const ibo = gl.createBuffer()
		const usage = this.dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW
		gl.bindVertexArray(vao)
		const bufs = Array.map(this.gpuAttrs, attr => {
			const buf = gl.createBuffer()
			gl.bindBuffer(gl.ARRAY_BUFFER, buf)
			gl.bufferData(gl.ARRAY_BUFFER, this.dynamic ? attr[0] : attr[0].subarray(0, this.n * attr[1]), usage)
			gl.enableVertexAttribArray(attr[2])
			gl.vertexAttribPointer(attr[2], attr[1], gl.FLOAT, false, 0, 0)
			return buf
		})
		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)
		gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.dynamic ? this.I : this.I.subarray(0, this.i), usage)
		// oxlint-disable-next-line unicorn/no-null -- WebGL unbind requires null
		gl.bindVertexArray(null)
		this.vao = Option.some(vao)
		this.bufs = Option.some(bufs)
		this.ibo = Option.some(ibo)
	}

	upload() {
		const gl = Option.getOrUndefined(this.gl)
		const bufs = Option.getOrUndefined(this.bufs)
		const ibo = Option.getOrUndefined(this.ibo)
		if (Predicate.isUndefined(gl) || Predicate.isUndefined(bufs) || Predicate.isUndefined(ibo) || this.i === 0) {
			return
		}
		Array.forEach(this.gpuAttrs, (attr, k) => {
			const buf = bufs[k]
			if (Predicate.isNotUndefined(buf)) {
				gl.bindBuffer(gl.ARRAY_BUFFER, buf)
				gl.bufferSubData(gl.ARRAY_BUFFER, 0, attr[0].subarray(0, this.n * attr[1]))
			}
		})
		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)
		gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, this.I.subarray(0, this.i))
	}

	draw() {
		const gl = Option.getOrUndefined(this.gl)
		const vao = Option.getOrUndefined(this.vao)
		if (Predicate.isUndefined(gl) || Predicate.isUndefined(vao) || this.i === 0) return
		gl.bindVertexArray(vao)
		gl.drawElements(gl.TRIANGLES, this.i, gl.UNSIGNED_INT, 0)
	}

	dispose() {
		const gl = Option.getOrUndefined(this.gl)
		if (Predicate.isUndefined(gl)) return
		Option.map(this.vao, vao => gl.deleteVertexArray(vao))
		Option.map(this.ibo, ibo => gl.deleteBuffer(ibo))
		Option.map(this.bufs, bufs => {
			for (const b of bufs) gl.deleteBuffer(b)
		})
	}
}

export type SolidVertexOptions = {
	readonly haze?: number
	readonly kind: number
	readonly occ?: number
	readonly seed?: number
	readonly top?: number
}

export class Solid extends IndexedMesh {
	P: Float32Array<ArrayBuffer>
	N: Float32Array<ArrayBuffer>
	T: Float32Array<ArrayBuffer>
	A: Float32Array<ArrayBuffer>
	O: Float32Array<ArrayBuffer>

	constructor(cap = 0) {
		super(cap, 6)
		const initial = cap > 0 ? cap : 4096
		this.P = new Float32Array(initial * 3)
		this.N = new Float32Array(initial * 3)
		this.T = new Float32Array(initial * 2)
		this.A = new Float32Array(initial * 4)
		this.O = new Float32Array(initial)
		this.gpuAttrs = this.buildAttrs()
	}

	private buildAttrs() {
		return [
			Tuple.make(this.P, 3, 0),
			Tuple.make(this.N, 3, 1),
			Tuple.make(this.T, 2, 2),
			Tuple.make(this.A, 4, 3),
			Tuple.make(this.O, 1, 4)
		] satisfies readonly MeshAttr[]
	}

	v(p: Vec3, n: Vec3, u: number, v: number, options: SolidVertexOptions) {
		const idx = this.n
		this.n = Number.increment(this.n)
		if (!this.dynamic && this.n > this.O.length) {
			this.P = growF32(this.P, this.n * 3)
			this.N = growF32(this.N, this.n * 3)
			this.T = growF32(this.T, this.n * 2)
			this.A = growF32(this.A, this.n * 4)
			this.O = growF32(this.O, this.n)
			this.gpuAttrs = this.buildAttrs()
		}
		if (idx >= this.O.length) return idx
		this.P[idx * 3] = p[0]
		this.P[Number.increment(idx * 3)] = p[1]
		this.P[idx * 3 + 2] = p[2]
		this.N[idx * 3] = n[0]
		this.N[Number.increment(idx * 3)] = n[1]
		this.N[idx * 3 + 2] = n[2]
		this.T[idx * 2] = u
		this.T[Number.increment(idx * 2)] = v
		this.A[idx * 4] = options.kind
		this.A[Number.increment(idx * 4)] = options.occ ?? 0
		this.A[idx * 4 + 2] = options.seed ?? 0
		this.A[idx * 4 + 3] = options.haze ?? 0
		this.O[idx] = options.top ?? 1
		return idx
	}

	t(a: number, b: number, c: number) {
		const x = a * 3
		const y = b * 3
		const z = c * 3
		const ux = f32(this.P, y) - f32(this.P, x)
		const uy = f32(this.P, Number.increment(y)) - f32(this.P, Number.increment(x))
		const uz = f32(this.P, y + 2) - f32(this.P, x + 2)
		const vx = f32(this.P, z) - f32(this.P, x)
		const vy = f32(this.P, Number.increment(z)) - f32(this.P, Number.increment(x))
		const vz = f32(this.P, z + 2) - f32(this.P, x + 2)
		const nx = f32(this.N, x) + f32(this.N, y) + f32(this.N, z)
		const ny = f32(this.N, Number.increment(x)) + f32(this.N, Number.increment(y)) + f32(this.N, Number.increment(z))
		const nz = f32(this.N, x + 2) + f32(this.N, y + 2) + f32(this.N, z + 2)
		const flip = (uy * vz - uz * vy) * nx + (uz * vx - ux * vz) * ny + (ux * vy - uy * vx) * nz < 0
		if (!this.dynamic && this.i + 3 > this.I.length) {
			this.I = growU32(this.I, this.i + 3)
		}
		if (this.i + 3 > this.I.length) return
		this.I[this.i] = a
		this.I[Number.increment(this.i)] = flip ? c : b
		this.I[this.i + 2] = flip ? b : c
		this.i += 3
	}

	grid(base: number, cols: number, rows: number) {
		const stride = Number.increment(cols)
		for (const j of Array.range(0, Number.decrement(rows))) {
			for (const i of Array.range(0, Number.decrement(cols))) {
				const a = base + j * stride + i
				this.t(a, Number.increment(a), a + stride)
				this.t(Number.increment(a), Number.increment(a + stride), a + stride)
			}
		}
	}

	// Sort triangles front-to-back from the arena centre for early-Z savings.
	sortFrontToBack() {
		const triCount = Math.floor(this.i / 3)
		if (triCount <= 1) return
		const dist = new Float32Array(triCount)
		for (const k of Array.range(0, Number.decrement(triCount))) {
			const v = (this.I[k * 3] ?? 0) * 3
			dist[k] = Math.hypot(f32(this.P, v), Number.decrement(f32(this.P, Number.increment(v))), f32(this.P, v + 2))
		}
		const order = Array.sortWith(Array.range(0, Number.decrement(triCount)), k => dist[k] ?? 0, Order.Number)
		const next = new Uint32Array(this.i)
		Array.forEach(order, (triIdx, k) => {
			const src = triIdx * 3
			next[k * 3] = this.I[src] ?? 0
			next[Number.increment(k * 3)] = this.I[Number.increment(src)] ?? 0
			next[k * 3 + 2] = this.I[src + 2] ?? 0
		})
		this.I.set(next, 0)
	}
}

export type LineOptions = {
	readonly haze?: number | readonly number[]
	readonly id?: number
	readonly mn?: number
	readonly mx?: number
	readonly tone?: number
}

export class Lines extends IndexedMesh {
	P: Float32Array<ArrayBuffer>
	D: Float32Array<ArrayBuffer>
	S: Float32Array<ArrayBuffer>
	E: Float32Array<ArrayBuffer>

	constructor(cap = 0) {
		super(cap, 3)
		const initial = cap > 0 ? cap : 4096
		this.P = new Float32Array(initial * 3)
		this.D = new Float32Array(initial * 3)
		this.S = new Float32Array(initial * 4)
		this.E = new Float32Array(initial * 2)
		this.gpuAttrs = this.buildAttrs()
	}

	private buildAttrs() {
		return [
			Tuple.make(this.P, 3, 0),
			Tuple.make(this.D, 3, 1),
			Tuple.make(this.S, 4, 2),
			Tuple.make(this.E, 2, 3)
		] satisfies readonly MeshAttr[]
	}

	private pushVertex(
		p: Vec3,
		d: Vec3,
		side: number,
		style: {readonly edge: number; readonly mn: number; readonly mx: number; readonly tone: number; readonly w: number}
	) {
		const idx = this.n
		this.n = Number.increment(this.n)
		if (!this.dynamic && this.n > this.P.length / 3) {
			this.P = growF32(this.P, this.n * 3)
			this.D = growF32(this.D, this.n * 3)
			this.S = growF32(this.S, this.n * 4)
			this.E = growF32(this.E, this.n * 2)
			this.gpuAttrs = this.buildAttrs()
		}
		if (idx * 3 + 2 >= this.P.length) return
		this.P[idx * 3] = p[0]
		this.P[Number.increment(idx * 3)] = p[1]
		this.P[idx * 3 + 2] = p[2]
		this.D[idx * 3] = d[0]
		this.D[Number.increment(idx * 3)] = d[1]
		this.D[idx * 3 + 2] = d[2]
		this.S[idx * 4] = style.w
		this.S[Number.increment(idx * 4)] = style.mn
		this.S[idx * 4 + 2] = style.mx
		this.S[idx * 4 + 3] = style.tone
		this.E[idx * 2] = side
		this.E[Number.increment(idx * 2)] = style.edge
	}

	private pushQuad() {
		if (!this.dynamic && this.i + 6 > this.I.length) {
			this.I = growU32(this.I, this.i + 6)
		}
		if (this.i + 6 > this.I.length) return
		const base = this.n - 4
		this.I[this.i] = base
		this.I[Number.increment(this.i)] = Number.increment(base)
		this.I[this.i + 2] = base + 2
		this.I[this.i + 3] = base + 2
		this.I[this.i + 4] = Number.increment(base)
		this.I[this.i + 5] = base + 3
		this.i += 6
	}

	line(pts: readonly Vec3[], width: number | readonly number[], options: LineOptions = {}) {
		const m = pts.length
		if (m < 2) return
		const tone = options.tone ?? 0.02
		const haze = options.haze ?? 0
		const mn = options.mn ?? 0.55
		const mx = options.mx ?? 5
		const id = options.id ?? 0
		Array.forEach(pts, (p, k) => {
			const a = pts[Number.max(0, Number.decrement(k))] ?? p
			const b = pts[Number.min(Number.decrement(m), Number.increment(k))] ?? p
			const d = unit(sub(b, a))
			const endpointScale = k === 0 || k === Number.decrement(m) ? 0.25 : 1
			const w = Predicate.isNumber(width) ? width * endpointScale : (width[k] ?? 0.02)
			const style = {edge: (Predicate.isNumber(haze) ? haze : (haze[k] ?? 0)) + id * 10, mn, mx, tone, w}
			this.pushVertex(p, d, -1, style)
			this.pushVertex(p, d, 1, style)
			if (k > 0) this.pushQuad()
		})
	}
}

export function landHeight(x: number, z: number) {
	const r = Math.hypot(x, z)
	return (
		-46 +
		smooth(60, 260, r) *
			(16 * noise1(x * 0.018, 2) * noise1(z * 0.02, 5) + 20 * Math.exp(-(((x - 170) / 80) ** 2) - ((z + 60) / 90) ** 2))
	)
}

type BoxSpec = {
	readonly city: boolean
	readonly floor: boolean
	readonly hi: Vec3
	readonly hole: boolean
	readonly hz: number
	readonly id: Option.Option<number>
	readonly lo: Vec3
	readonly lowest: boolean
	readonly small: boolean
	readonly transform: Option.Option<readonly [Vec3, Frame3]>
	readonly w: number
}

type BoxOptions = {
	readonly city?: boolean
	readonly floor?: boolean
	readonly hole?: boolean
	readonly hz?: number
	readonly id?: number
	readonly lowest?: boolean
	readonly small?: boolean
	readonly transform?: readonly [Vec3, Frame3]
	readonly w?: number
}

function makeBox(lo: Vec3, hi: Vec3, options: BoxOptions = {}) {
	const d = Math.hypot(Number.max(lo[0], Number.max(-hi[0], 0)), Number.max(lo[2], Number.max(-hi[2], 0)))
	const dist = Number.max(0, Math.hypot(d, Number.max(0, lo[1]) * 0.6) - 14)
	const hz = options.hz ?? Number.round(clamp((dist - 16) / 190) ** 0.62 * 0.9 * 9, 0) / 9
	return {
		city: options.city ?? false,
		floor: options.floor ?? false,
		hi,
		hole: options.hole ?? false,
		hz,
		id: Option.fromUndefinedOr(options.id),
		lo,
		lowest: options.lowest ?? false,
		small: options.small ?? false,
		transform: Option.fromUndefinedOr(options.transform),
		w: options.w ?? 1
	} satisfies BoxSpec
}

function makeLean(origin: Vec3, dims: Vec3, angles: Vec3, options: {readonly hz?: number; readonly w?: number} = {}) {
	const x = origin[0]
	const y = origin[1]
	const z = origin[2]
	const hw = dims[0] / 2
	const hd = dims[2] / 2
	const cy = Math.cos(angles[0])
	const sy = Math.sin(angles[0])
	const cp = Math.cos(-angles[1])
	const sp = Math.sin(-angles[1])
	const cr = Math.cos(angles[2])
	const sr = Math.sin(angles[2])
	const basis: Frame3 = [
		[cy * cr + sy * sp * sr, cp * sr, -sy * cr + cy * sp * sr],
		[-cy * sr + sy * sp * cr, cp * cr, sy * sr + cy * sp * cr],
		[sy * cp, -sp, cy * cp]
	]
	return makeBox([x - hw, y, z - hd], [x + hw, y + dims[1], z + hd], {
		hz: options.hz ?? 0.05,
		transform: [origin, basis],
		w: options.w ?? 1.6
	})
}

function pieceWidth(use: SitePiece['use']) {
	if (use === 'floor') return 1.1
	if (use === 'stair') return 0.55
	return use === 'rail' ? 0.8 : 1.3
}

function buildCityCell(i: number, j: number, cityRand: () => number) {
	const x = i * 27 + (cityRand() - 0.5) * 9
	const z = j * 27 + (cityRand() - 0.5) * 9
	const r = Math.hypot(x, z)
	const w = 7 + cityRand() * 5
	const d = 7 + cityRand() * 5
	if (
		!Number.between(r, {maximum: 250, minimum: 38}) ||
		cityRand() < 0.12 ||
		(Math.abs(x + z * 0.4 - 30) < 11 && r > 40)
	) {
		cityRand()
		cityRand()
		return Array.empty<BoxSpec>()
	}
	const big = cityRand() < 0.09 && r > 95
	const y = big ? 20 + cityRand() * 70 : -40 + cityRand() ** 1.7 * (22 + r * 0.14)
	const hz = clamp((r - 30) / 260) ** 0.8 * 0.72
	const main = makeBox([x - w, -62, z - d], [x + w, y, z + d], {city: true, hz, w: 1.5})
	if (cityRand() < 0.45 && !big) {
		return [
			main,
			makeBox([x - w * 0.5, y, z - d * 0.4], [x + w * 0.2, y + 2 + cityRand() * 5, z + d * 0.5], {city: true, hz, w: 1})
		]
	}
	return [main]
}

function intersectBox(p: Vec3, d: Vec3, b: BoxSpec, best: number) {
	const clip = Array.reduce<number, readonly [number, number]>(AXES_3, [0, best], (slab, k) => {
		if (slab[0] > slab[1]) return slab
		const dk = vecAt(d, k)
		const inv = 1 / (dk === 0 ? 1e-9 : dk)
		const raw0 = (vecAt(b.lo, k) - vecAt(p, k)) * inv
		const raw1 = (vecAt(b.hi, k) - vecAt(p, k)) * inv
		const t0 = Number.min(raw0, raw1)
		const t1 = Number.max(raw0, raw1)
		return Tuple.make(Number.max(slab[0], t0), Number.min(slab[1], t1))
	})
	return clip[0] < clip[1] && clip[0] < best ? clip[0] : best
}

function isInside(p: Vec3, list: readonly BoxSpec[], me: BoxSpec) {
	return Array.some(
		list,
		b =>
			b !== me &&
			!b.hole &&
			p[0] > b.lo[0] &&
			p[0] < b.hi[0] &&
			p[1] > b.lo[1] &&
			p[1] < b.hi[1] &&
			p[2] > b.lo[2] &&
			p[2] < b.hi[2]
	)
}

function toWorldPoint(box: BoxSpec, p: Vec3) {
	const tr = Option.getOrUndefined(box.transform)
	return Predicate.isUndefined(tr) ? p : add(tr[0], turnBy(tr[1], sub(p, tr[0])))
}

function toWorldNormal(box: BoxSpec, n: Vec3) {
	const tr = Option.getOrUndefined(box.transform)
	return Predicate.isUndefined(tr) ? n : turnBy(tr[1], n)
}

function faceCounts(box: BoxSpec, ax: number, lu: number, lv: number) {
	if (box.city) return Tuple.make(2, ax === 1 ? 1 : 4)
	if (box.small || box.hole) return Tuple.make(1, 1)
	const big = Number.max(lu, lv)
	const stepU = box.floor ? 1.6 : Number.max(1.4, big / 14)
	const stepV = box.floor && ax === 1 ? 1.6 : Number.max(1.4, big / 16)
	return Tuple.make(clamp(Math.ceil(lu / stepU), 1, 30), clamp(Math.ceil(lv / stepV), 1, 46))
}

function faceMarginOffset(index: number, count: number) {
	if (count <= 1) return 0
	if (index === 0) return 0.3
	return index === count ? -0.3 : 0
}

function facePoint(box: BoxSpec, ax: number, sg: number, uFrac: number, vFrac: number) {
	const size = sub(box.hi, box.lo)
	if (ax === 0) {
		return Tuple.make(sg > 0 ? box.hi[0] : box.lo[0], box.lo[1] + size[1] * vFrac, box.lo[2] + size[2] * uFrac)
	}
	if (ax === 1) {
		return Tuple.make(box.lo[0] + size[0] * uFrac, sg > 0 ? box.hi[1] : box.lo[1], box.lo[2] + size[2] * vFrac)
	}
	return Tuple.make(box.lo[0] + size[0] * uFrac, box.lo[1] + size[1] * vFrac, sg > 0 ? box.hi[2] : box.lo[2])
}

function faceProbe(p: Vec3, ax: number, sg: number, du: number, dv: number) {
	if (ax === 0) return Tuple.make(p[0] + sg * 0.04, p[1] + dv, p[2] + du)
	if (ax === 1) return Tuple.make(p[0] + du, p[1] + sg * 0.04, p[2] + dv)
	return Tuple.make(p[0] + du, p[1] + dv, p[2] + sg * 0.04)
}

type FaceContext = {
	readonly ax: number
	readonly box: BoxSpec
	readonly cu: number
	readonly cv: number
	readonly faceSeed: number
	readonly idOffset: number
	readonly kind: number
	readonly maxDist: number
	readonly n: Vec3
	readonly nearby: readonly BoxSpec[]
	readonly sg: number
	readonly tb: Vec3
	readonly tc: Vec3
	readonly wide: boolean
}

function sampleOcclusion(ctx: FaceContext, py: number, probe: Vec3) {
	if (ctx.box.city) return ctx.ax === 1 ? 0 : 0.75 * smooth(-22, -50, py)
	if (isInside(probe, ctx.nearby, ctx.box)) return 1
	return clamp(
		(Number.sumAll(
			Array.map(AO_DIRS, d => {
				const w: Vec3 = [
					ctx.tb[0] * d[0] + ctx.tc[0] * d[2] + ctx.n[0] * d[1],
					ctx.tb[1] * d[0] + ctx.tc[1] * d[2] + ctx.n[1] * d[1],
					ctx.tb[2] * d[0] + ctx.tc[2] * d[2] + ctx.n[2] * d[1]
				]
				return 1 - Array.reduce(ctx.nearby, ctx.maxDist, (best, b) => intersectBox(probe, w, b, best)) / ctx.maxDist
			})
		) /
			12) *
			1.45,
		0,
		0.8
	)
}

function faceUv(box: BoxSpec, ax: number, p: Vec3, options: {readonly wide: boolean}) {
	const pu = vecAt(p, ax === 0 ? 2 : 0)
	const pv = vecAt(p, ax === 1 ? 2 : 1)
	if (box.floor && ax === 1) return Tuple.make(p[2] + 0.15 * p[0], p[0])
	return options.wide ? Tuple.make(p[1], pu) : Tuple.make(pu, pv)
}

function faceKind(box: BoxSpec, ax: number) {
	if (box.hole) return 1
	return box.floor && ax === 1 ? 9 : 0
}

function addFaceVertex(solid: Solid, ctx: FaceContext, i: number, j: number) {
	const p = facePoint(ctx.box, ctx.ax, ctx.sg, i / ctx.cu, j / ctx.cv)
	const probe = faceProbe(p, ctx.ax, ctx.sg, faceMarginOffset(i, ctx.cu), faceMarginOffset(j, ctx.cv))
	const occ = ctx.box.hole ? 1 : sampleOcclusion(ctx, p[1], probe)
	const uv = faceUv(ctx.box, ctx.ax, p, {wide: ctx.wide})
	const lowHaze = ctx.box.lo[1] < -20 ? smooth(-8, -60, p[1]) * 0.42 : 0
	const haze = clamp(ctx.box.hz + smooth(60, 190, p[1]) * 0.55 + lowHaze, 0, 0.96)
	const topVal = ctx.wide || ctx.box.small || ctx.ax === 1 ? 99 : ctx.box.hi[1] - p[1]
	solid.v(toWorldPoint(ctx.box, p), toWorldNormal(ctx.box, ctx.n), uv[0], uv[1], {
		haze,
		kind: ctx.kind,
		occ,
		seed: ctx.faceSeed,
		top: ctx.idOffset + topVal
	})
}

function buildBoxFace(
	solid: Solid,
	box: BoxSpec,
	nearby: readonly BoxSpec[],
	params: {readonly ax: number; readonly maxDist: number; readonly seed: number; readonly sg: number}
) {
	if (params.ax === 1 && params.sg < 0 && box.lo[1] <= 0 && Option.isNone(box.id)) return
	const size = sub(box.hi, box.lo)
	const n: Vec3 = [params.ax === 0 ? params.sg : 0, params.ax === 1 ? params.sg : 0, params.ax === 2 ? params.sg : 0]
	const lu = vecAt(size, params.ax === 0 ? 2 : 0)
	const lv = vecAt(size, params.ax === 1 ? 2 : 1)
	const counts = faceCounts(box, params.ax, lu, lv)
	const proj = dot(UP_REF, n)
	const tb = unit([UP_REF[0] - n[0] * proj, UP_REF[1] - n[1] * proj, UP_REF[2] - n[2] * proj])
	const ctx: FaceContext = {
		ax: params.ax,
		box,
		cu: counts[0],
		cv: counts[1],
		faceSeed: params.seed + (params.ax * 5.1 + params.sg) * Math.sign(params.seed),
		idOffset: Option.getOrElse(box.id, Function.constant(0)) * 1000,
		kind: faceKind(box, params.ax),
		maxDist: params.maxDist,
		n,
		nearby,
		sg: params.sg,
		tb,
		tc: cross(n, tb),
		wide: params.ax !== 1 && lu > lv * 2.5
	}
	const base: number = solid.n
	for (const j of Array.range(0, ctx.cv)) {
		for (const i of Array.range(0, ctx.cu)) addFaceVertex(solid, ctx, i, j)
	}
	solid.grid(base, ctx.cu, ctx.cv)
}

type EdgeSpec = {
	readonly ax: number
	readonly axBase: Vec3
	readonly box: BoxSpec
	readonly length: number
	readonly nearby: readonly BoxSpec[]
	readonly out: Vec3
}

function edgeCoord(axis: number, a1: number, a2: number, s1: number, s2: number) {
	if (a1 === axis) return s1 === 1 ? 1 : -1
	if (a2 === axis) return s2 === 1 ? 1 : -1
	return 0
}

function edgeBaseCoord(box: BoxSpec, axis: number, a1: number, a2: number, s1: number, s2: number) {
	if (a1 === axis) return s1 === 1 ? vecAt(box.hi, axis) : vecAt(box.lo, axis)
	if (a2 === axis) return s2 === 1 ? vecAt(box.hi, axis) : vecAt(box.lo, axis)
	return 0
}

function flushEdgeRun(
	lines: Lines,
	box: BoxSpec,
	runPts: readonly Vec3[],
	runHz: readonly number[],
	params: {readonly seed: number; readonly width: number}
) {
	if (runPts.length <= 1) return
	const worldPts = Array.map(runPts, pt => toWorldPoint(box, pt))
	const ws = Array.makeBy(
		runPts.length,
		idx =>
			params.width *
			(0.35 + 0.65 * Math.sin(Math.PI * clamp((idx + 0.35) / (runPts.length - 0.3))) ** 0.6) *
			(0.7 + 0.6 * hash(params.seed + idx))
	)
	lines.line(worldPts, ws, {
		haze: runHz,
		id: Option.getOrElse(box.id, Function.constant(0)),
		mn: 0.62,
		mx: 6,
		tone: 0.03
	})
}

function edgeStepCount(box: BoxSpec, length: number) {
	if (box.city) return 5
	if (box.small) return 3
	return clamp(Math.ceil(length / Number.max(0.5, length / 26)), 3, 30)
}

function edgePoint(edge: EdgeSpec, t: number, off: number, seed: number, wob: number) {
	return Tuple.make(
		edge.ax === 0
			? edge.box.lo[0] + edge.length * t
			: edge.axBase[0] + edge.out[0] * (0.008 + off) + noise1(t * 5, seed) * wob,
		edge.ax === 1
			? edge.box.lo[1] + edge.length * t
			: edge.axBase[1] + edge.out[1] * (0.008 + off) + noise1(t * 5, Number.increment(seed)) * wob,
		edge.ax === 2
			? edge.box.lo[2] + edge.length * t
			: edge.axBase[2] + edge.out[2] * (0.008 + off) + noise1(t * 5, seed + 2) * wob
	) satisfies Vec3
}

function strokeBoxEdge(
	lines: Lines,
	edge: EdgeSpec,
	rand: () => number,
	params: {readonly from: number; readonly off: number; readonly to: number; readonly width: number}
) {
	const m = edgeStepCount(edge.box, edge.length)
	const seed = rand() * 99
	const wob = Number.min(0.05, edge.length * 0.0022)
	const runPts = MutableRef.make<readonly Vec3[]>([])
	const runHz = MutableRef.make<readonly number[]>([])
	const gap = MutableRef.make(0)

	function flush() {
		flushEdgeRun(lines, edge.box, MutableRef.get(runPts), MutableRef.get(runHz), {seed, width: params.width})
		MutableRef.set(runPts, [])
		MutableRef.set(runHz, [])
	}

	for (const i of Array.range(0, m)) {
		const t = lerp(params.from, params.to, i / m)
		const p = edgePoint(edge, t, params.off, seed, wob)
		if (MutableRef.get(gap) > 0) {
			MutableRef.set(gap, Number.decrement(MutableRef.get(gap)))
			flush()
		} else if (t > 0 && t < 1 && isInside(add(p, edge.out, 0.05), edge.nearby, edge.box)) {
			flush()
		} else {
			const lowHaze = p[1] < -8 ? smooth(-8, -60, p[1]) * 0.42 : 0
			MutableRef.set(runPts, [...MutableRef.get(runPts), p])
			MutableRef.set(runHz, [
				...MutableRef.get(runHz),
				clamp(edge.box.hz + smooth(60, 190, p[1]) * 0.55 + lowHaze, 0, 0.95)
			])
			if (edge.length > 3 && i > 2 && i < m - 2 && rand() < 0.07) {
				MutableRef.set(gap, 1)
				flush()
			}
		}
	}
	flush()
}

function edgeWeight(heavy: number) {
	if (heavy > 0.7) return 0.15
	return heavy > 0.35 ? 0.034 : 0.016
}

function buildBoxEdge(
	lines: Lines,
	box: BoxSpec,
	nearby: readonly BoxSpec[],
	rand: () => number,
	params: {readonly ax: number; readonly s1: number; readonly s2: number}
) {
	const a1 = Number.increment(params.ax) % 3
	const a2 = (params.ax + 2) % 3
	const nonVerticalSign = a1 === 1 ? params.s1 : params.s2
	const ysign = params.ax === 1 ? 1 : nonVerticalSign
	if ((box.lowest || (box.city && params.ax !== 1)) && ysign === 0) return
	if (box.hole && params.ax !== 1 && ysign === 0) return
	const length = vecAt(box.hi, params.ax) - vecAt(box.lo, params.ax)
	const width = box.w * edgeWeight(rand()) * (length > 30 ? 1.9 : 1)
	const edge: EdgeSpec = {
		ax: params.ax,
		axBase: [
			edgeBaseCoord(box, 0, a1, a2, params.s1, params.s2),
			edgeBaseCoord(box, 1, a1, a2, params.s1, params.s2),
			edgeBaseCoord(box, 2, a1, a2, params.s1, params.s2)
		],
		box,
		length,
		nearby,
		out: [
			edgeCoord(0, a1, a2, params.s1, params.s2),
			edgeCoord(1, a1, a2, params.s1, params.s2),
			edgeCoord(2, a1, a2, params.s1, params.s2)
		]
	}
	const over = clamp(length * 0.035, 0.05, 1.6) / length
	strokeBoxEdge(lines, edge, rand, {from: -over * rand() ** 0.6, off: 0, to: 1 + over * rand() ** 0.6, width})
	if (length > 2 && !box.city && !box.small && rand() < 0.38) {
		strokeBoxEdge(lines, edge, rand, {
			from: rand() * 0.4 - over,
			off: 0.012 * Number.min(4, 1 + length / 12),
			to: 0.55 + rand() * 0.45 + over,
			width: width * 0.4
		})
	}
}

function addCable(
	lines: Lines,
	a: Vec3,
	b: Vec3,
	params: {readonly haze: number; readonly sag: number; readonly width: number}
) {
	const pts = Array.makeBy(27, i => {
		const t = i / 26
		return Tuple.make(
			lerp(a[0], b[0], t),
			lerp(a[1], b[1], t) - Math.sin(Math.PI * t) * params.sag,
			lerp(a[2], b[2], t)
		)
	})
	const ws = Array.makeBy(27, () => params.width)
	lines.line(pts, ws, {haze: params.haze, mn: 0.6, mx: 2.2, tone: 0.03})
}

function buildMeadow(solid: Solid) {
	const rings = 40
	const seg = 72
	const meadowBase: number = solid.n
	for (const j of Array.range(0, rings)) {
		for (const i of Array.range(0, seg)) {
			const r = 16 + 260 * (j / rings) ** 1.6
			const a = (i / seg) * Math.PI * 2
			const x = Math.cos(a) * r
			const z = Math.sin(a) * r
			const y = landHeight(x, z)
			const e = 1 + r * 0.02
			const n = unit([landHeight(x - e, z) - landHeight(x + e, z), 2 * e, landHeight(x, z - e) - landHeight(x, z + e)])
			solid.v([x, y, z], n, x, z, {haze: 0.12 + clamp((r - 40) / 230) * 0.66, kind: 11, occ: 0, seed: 3})
		}
	}
	solid.grid(meadowBase, seg, rings)
}

function buildGrassField() {
	const size = 512
	const field = new Float32Array(size * size * 2)
	for (const j of Array.range(0, Number.decrement(size))) {
		for (const i of Array.range(0, Number.decrement(size))) {
			const x = ((i + 0.5) / size) * 40 - 20
			const z = ((j + 0.5) / size) * 40 - 20
			const k = (j * size + i) * 2
			field[k] = -5
			field[Number.increment(k)] = Math.abs(x) > 15.8 || Math.abs(z) > 15.8 ? 1 : 0
		}
	}
	return {field, size}
}

export type BuiltCourt = {
	readonly field: Float32Array<ArrayBuffer>
	readonly lines: Lines
	readonly size: number
	readonly solid: Solid
}

export function buildCourt(site: readonly SitePiece[]): BuiltCourt {
	const siteBoxes = Array.map(site, (p, i) =>
		makeBox([p.x - p.w, p.y - p.h, p.z - p.d], [p.x + p.w, p.y + p.h, p.z + p.d], {
			floor: p.use === 'floor' || p.use === 'stair',
			hz: 0,
			id: Number.increment(i),
			lowest: p.id === 'low',
			small: p.use === 'stair' || p.use === 'rail',
			w: pieceWidth(p.use)
		})
	)
	const towerBoxes: readonly BoxSpec[] = [
		makeBox([-17.5, -60, -17.5], [17.5, -6.4, 17.5], {hz: 0.02, w: 1.8}),
		makeBox([-30, -60, -34], [-17.5, 34, -19], {hz: 0.03, w: 2}),
		makeBox([-34, 34, -40], [-9, 44, -17], {hz: 0.04, w: 2}),
		makeBox([-24, 44, -32], [-20, 62, -28], {hz: 0.05, w: 1.4}),
		makeBox([-19, 28, -24], [-13, 34, -18], {hz: 0.04, w: 1.4}),
		...Array.makeBy(9, i =>
			makeBox([-22.8, -2 + i * 3.6, -19.02], [-21.6, 0.4 + i * 3.6, -18.94], {hole: true, hz: 0.03, w: 0.4})
		),
		...Array.makeBy(8, i =>
			makeBox([-17.52, -34 + i * 3.4, 17.48], [-10, -32.2 + i * 3.4, 17.56], {hole: true, hz: 0.02, w: 0.4})
		),
		makeBox([12, -60, -92], [24, 30, -76], {hz: 0.14, w: 2}),
		makeBox([52, -60, -100], [64, 24, -84], {hz: 0.17, w: 2}),
		makeBox([4, 30, -98], [72, 44, -72], {hz: 0.15, w: 2}),
		makeLean([30, -52, -40], [13, 62, 5], [-0.35, 0.06, 0.2], {w: 1.9}),
		makeLean([-52, -52, 44], [15, 74, 6], [2.3, -0.08, 0.14], {hz: 0.08, w: 1.9})
	]
	const cityRand = rng(1234)
	const boxes = [
		...siteBoxes,
		...towerBoxes,
		...Array.flatMap(Array.range(-9, 9), i => Array.flatMap(Array.range(-9, 9), j => buildCityCell(i, j, cityRand)))
	]
	const solid = new Solid()
	const lines = new Lines()
	const rand = rng(77)

	Array.forEach(boxes, (box, index) => {
		const size = sub(box.hi, box.lo)
		const maxSize = Number.max(size[0], Number.max(size[1], size[2]))
		const maxDist = box.floor ? 26 : clamp(maxSize * 0.4, 4, 26)
		const nearby = box.city
			? []
			: Array.filter(
					boxes,
					b =>
						!b.hole &&
						!b.city &&
						b.lo[0] < box.hi[0] + maxDist &&
						b.lo[1] < box.hi[1] + maxDist &&
						b.lo[2] < box.hi[2] + maxDist &&
						b.hi[0] > box.lo[0] - maxDist &&
						b.hi[1] > box.lo[1] - maxDist &&
						b.hi[2] > box.lo[2] - maxDist
				)
		const seed = (box.city ? -1 : 1) * (Number.increment(index) * 1.7)
		for (const ax of AXES_3) {
			for (const sg of SIGNS_2) buildBoxFace(solid, box, nearby, {ax, maxDist, seed, sg})
		}
		for (const ax of AXES_3) {
			for (const s1 of BITS_2) {
				for (const s2 of BITS_2) buildBoxEdge(lines, box, nearby, rand, {ax, s1, s2})
			}
		}
	})

	addCable(lines, [-22, 58, -28], [30, 38, 10], {haze: 0.08, sag: 16, width: 0.1})
	addCable(lines, [-22, 61, -28], [34, 42, 36], {haze: 0.08, sag: 22, width: 0.07})
	addCable(lines, [-16.2, 24, 8], [13.6, 11.5, -13.4], {haze: 0, sag: 6, width: 0.06})
	addCable(lines, [-16.2, 21, -3], [13.4, 6.4, 13.4], {haze: 0, sag: 4, width: 0.05})
	addCable(lines, [-13, 34, -20], [13.6, 11.5, -13.4], {haze: 0.02, sag: 5, width: 0.06})

	buildMeadow(solid)
	solid.sortFrontToBack()
	const grass = buildGrassField()
	return {field: grass.field, lines, size: grass.size, solid}
}
