// Blocks, tubes and balls with worn edges, and the pen's strokes along them. Numbers only: what is drawn is also what is solid.
import {Array, Function, MutableRef, Number, Option, Predicate, Record, Struct, Tuple, pipe} from 'effect'

import type {Chance} from './chance.ts'

import type {OrientedBox} from '#rules/hits.ts'
import {add, clamp, cross, dot, forRange, len, mul, sub, unit} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const SIDEWAYS: Vec3 = [0.31, 0.2, 0.93]
const WHITE: Vec3 = [1, 1, 1]
const SIGNS = [-1, 1] as const
const AXES = [0, 1, 2] as const
const STILL: Hang = [0, 0, 0, 0]

const TAU = Math.PI * 2
const EDGES = Array.flatMap(AXES, k => Array.flatMap(SIGNS, a => Array.map(SIGNS, c => Tuple.make(k, a, c))))

export const VERTEX = 48
export const STROKE = 18

export type Uv = readonly [number, number]
// Where a thing hangs: a point and how it swings; or, with the last number below 0, the bone that carries it.
export type Hang = readonly [number, number, number, number]
export type Frame = {readonly at: Vec3; readonly x: Vec3; readonly y: Vec3; readonly z: Vec3}

export type BoxOptions = {
	// Drawn, but nobody bumps into it.
	readonly air?: boolean
	// The quarter of the sheet of four that lies on it.
	readonly area?: Uv
	readonly bare?: boolean
	readonly bevel?: number
	readonly fit?: number
	readonly pen?: number
	readonly rx?: number
	readonly ry?: number
	readonly rz?: number
	readonly thin?: boolean
	readonly tint?: Vec3
	readonly uv?: Uv
}

export type RoundOptions = {readonly line?: boolean; readonly n?: number; readonly sq?: number; readonly tint?: Vec3}

export type PolyOptions = {
	// Faces keep the way they are wound: it is not one closed body.
	readonly open?: boolean
	readonly pen?: number
	readonly soft?: number
	readonly tint?: Vec3
}

export const HOME: Frame = {at: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1]}

export function turnBy(f: Frame, v: Vec3): Vec3 {
	return [
		f.x[0] * v[0] + f.y[0] * v[1] + f.z[0] * v[2],
		f.x[1] * v[0] + f.y[1] * v[1] + f.z[1] * v[2],
		f.x[2] * v[0] + f.y[2] * v[1] + f.z[2] * v[2]
	]
}

export function placeBy(f: Frame, v: Vec3): Vec3 {
	return add(turnBy(f, v), f.at)
}

export function facing(at: Vec3, yaw: number): Frame {
	const s = Math.sin(yaw)
	const c = Math.cos(yaw)
	return {at, x: [c, 0, -s], y: [0, 1, 0], z: [s, 0, c]}
}

// First about z, then y, then x.
export function tilted(at: Vec3, rx: number, ry: number, rz: number): Frame {
	const a = Math.cos(rx)
	const b = Math.sin(rx)
	const c = Math.cos(ry)
	const d = Math.sin(ry)
	const e = Math.cos(rz)
	const f = Math.sin(rz)
	return {
		at,
		x: [c * e, a * f + b * e * d, b * f - a * e * d],
		y: [-c * f, a * e - b * f * d, b * e + a * f * d],
		z: [d, -b * c, a * c]
	}
}

export function within(outer: Frame, inner: Frame): Frame {
	return {at: placeBy(outer, inner.at), x: turnBy(outer, inner.x), y: turnBy(outer, inner.y), z: turnBy(outer, inner.z)}
}

// Room for vertices or strokes that doubles when it is full.
export class Rows {
	n = 0
	bytes: Uint8Array<ArrayBuffer>
	floats: Float32Array<ArrayBuffer>
	view: DataView
	private readonly size: number

	constructor(size: number, room: number) {
		this.size = size
		this.bytes = new Uint8Array(size * room)
		this.floats = new Float32Array(this.bytes.buffer)
		this.view = new DataView(this.bytes.buffer)
	}

	clear() {
		this.n = 0
	}

	next() {
		if (Number.increment(this.n) * this.size > this.bytes.length) {
			const grown = new Uint8Array(this.bytes.length * 2)
			grown.set(this.bytes)
			this.bytes = grown
			this.floats = new Float32Array(grown.buffer)
			this.view = new DataView(grown.buffer)
		}
		const row = this.n
		this.n = Number.increment(row)
		return row
	}

	used() {
		return this.bytes.subarray(0, this.n * this.size)
	}
}

export type VertexOptions = {
	readonly edge: number
	readonly hang?: Hang
	readonly n: Vec3
	readonly p: Vec3
	readonly sd: number
	readonly tint: Vec3
	readonly uv: Uv
}

function small(value: number) {
	return Number.round(clamp(value, -1, 1) * 127, 0)
}

function medium(value: number) {
	return Number.round(clamp(value / 4, -1, 1) * 32_767, 0)
}

export class Vertices extends Rows {
	constructor(room = 256) {
		super(VERTEX, room)
	}

	put(v: VertexOptions) {
		const row = this.next()
		const f = row * 12
		const hang = v.hang ?? STILL
		this.floats[f] = v.p[0]
		this.floats[Number.increment(f)] = v.p[1]
		this.floats[f + 2] = v.p[2]
		const b = row * VERTEX + 12
		this.view.setInt8(b, small(v.n[0]))
		this.view.setInt8(Number.increment(b), small(v.n[1]))
		this.view.setInt8(b + 2, small(v.n[2]))
		this.view.setInt8(b + 3, small(v.sd))
		this.view.setInt16(b + 4, medium(v.tint[0]), true)
		this.view.setInt16(b + 6, medium(v.tint[1]), true)
		this.view.setInt16(b + 8, medium(v.tint[2]), true)
		this.view.setInt16(b + 10, medium(v.edge), true)
		this.floats[f + 6] = v.uv[0]
		this.floats[f + 7] = v.uv[1]
		this.floats.set(hang, f + 8)
	}
}

export class Strokes extends Rows {
	constructor(room = 64) {
		super(STROKE * 4, room)
	}

	// oxlint-disable-next-line eslint/max-params -- One stroke is two ends, two faces, its chance and its weight.
	put(a: Vec3, b: Vec3, n1: Vec3, n2: Vec3, seed: number, weight: number, hang: Hang = STILL) {
		const f = this.next() * STROKE
		this.floats.set(a, f)
		this.floats.set(b, f + 3)
		this.floats.set(n1, f + 6)
		this.floats.set(n2, f + 9)
		this.floats[f + 12] = seed
		this.floats[f + 13] = weight
		this.floats.set(hang, f + 14)
	}
}

function corner(k: number, a: number, c: number, s: number) {
	if (k === 0) return Tuple.make(s, a, c)
	return k === 1 ? Tuple.make(c, s, a) : Tuple.make(a, c, s)
}

function widest(v: Vec3) {
	const a = Math.abs(v[0])
	const b = Math.abs(v[1])
	const c = Math.abs(v[2])
	if (a >= b && a >= c) return 0
	return b >= c ? 1 : 2
}

function flatOf(k: number, p: Vec3) {
	if (k === 0) return Tuple.make(p[2], p[1])
	return k === 1 ? Tuple.make(p[0], p[2]) : Tuple.make(p[0], p[1])
}

type BoxPlan = {
	readonly bevel: number
	readonly chips: readonly number[]
	readonly frame: Frame
	readonly half: Vec3
	readonly look: BoxOptions
	readonly off: Uv
	readonly sd: number
	readonly tint: Vec3
	readonly y: number
}

// One end of the stroke along an edge of a block, a little inside its corner.
function endOf(plan: BoxPlan, k: number, a: number, c: number, q: number) {
	const b = plan.bevel * 0.3
	const s = corner(k, a, c, q)
	return placeBy(plan.frame, [
		s[0] * (plan.half[0] - (k === 0 ? 0 : b)),
		s[1] * (plan.half[1] - (k === 1 ? 0 : b)),
		s[2] * (plan.half[2] - (k === 2 ? 0 : b))
	])
}

type Ring = {readonly at: Vec3; readonly r: number; readonly x: Vec3; readonly y: Vec3}

export class Pile {
	readonly flat = new Vertices()
	// Round things have no edges to follow: their outline is a second skin.
	readonly round = new Vertices()
	readonly strokes = new Strokes()
	readonly blocks: OrientedBox[] = []
	frame = HOME
	hang = STILL
	private readonly chance: Chance

	constructor(chance: Chance) {
		this.chance = chance
	}

	tri(points: readonly [Vec3, Vec3, Vec3], n: Vec3, uv: (p: Vec3) => Uv, tint = WHITE, sd = 0.4) {
		for (const p of points) {
			this.flat.put({
				edge: 0,
				hang: this.hang,
				n: unit(turnBy(this.frame, n)),
				p: placeBy(this.frame, p),
				sd,
				tint,
				uv: uv(p)
			})
		}
	}

	line(a: Vec3, b: Vec3, n1: Vec3, n2: Vec3, weight = 1, seed = this.chance.r(0, 40)) {
		this.strokes.put(
			placeBy(this.frame, a),
			placeBy(this.frame, b),
			unit(turnBy(this.frame, n1)),
			unit(turnBy(this.frame, n2)),
			seed,
			weight,
			this.hang
		)
	}

	private edges(plan: BoxPlan) {
		for (const edge of EDGES) {
			const k = edge[0]
			const a = edge[1]
			const c = edge[2]
			// Cloth has one side to outline, not two a hair apart.
			if (plan.look.thin !== true || (k !== 2 && (k === 0 ? c : a) > 0)) {
				this.strokes.put(
					endOf(plan, k, a, c, -1),
					endOf(plan, k, a, c, 1),
					turnBy(plan.frame, corner(k, a, 0, 0)),
					turnBy(plan.frame, corner(k, 0, c, 0)),
					this.chance.r(0, 40),
					plan.look.pen ?? 1,
					this.hang
				)
			}
		}
	}

	private face(plan: BoxPlan, points: readonly Vec3[], edge: number) {
		const a = points[0] ?? WHITE
		const b = points[1] ?? WHITE
		const c = points[2] ?? WHITE
		const raw = cross(sub(b, a), sub(c, a))
		const out = dot(raw, add(a, c)) >= 0
		const n = unit(out ? raw : mul(raw, -1))
		const k = widest(n)
		const world = turnBy(plan.frame, n)
		const put = (p: Vec3) => {
			const flat = flatOf(k, p)
			// Fitted to the face, or laid on in metres.
			const up = k === 1 ? 0 : plan.y
			const q =
				Predicate.isNotUndefined(plan.look.fit) && k === 2
					? Tuple.make(
							((p[0] + plan.half[0]) / plan.half[0] / 2) * plan.look.fit,
							((p[1] + plan.half[1]) / plan.half[1] / 2) * plan.look.fit
						)
					: Tuple.make(flat[0] + plan.off[0], flat[1] + up + plan.off[1])
			this.flat.put({
				edge,
				hang: this.hang,
				n: world,
				p: placeBy(plan.frame, p),
				sd: plan.sd,
				tint: plan.tint,
				uv: Predicate.isUndefined(plan.look.area)
					? q
					: Tuple.make(plan.look.area[0] + clamp(q[0]) * 0.5, plan.look.area[1] + clamp(q[1]) * 0.5)
			})
		}
		forRange(2, points.length, 1, i => {
			const p = points[Number.decrement(i)] ?? a
			const q = points[i] ?? a
			put(a)
			put(out ? p : q)
			put(out ? q : p)
		})
	}

	// Six sides, twelve worn edges, eight worn corners.
	private faces(plan: BoxPlan) {
		function at(s: Vec3, k: number) {
			const chip = plan.chips[(s[0] > 0 ? 1 : 0) + (s[1] > 0 ? 2 : 0) + (s[2] > 0 ? 4 : 0)] ?? 1
			const cut = plan.bevel * chip
			return Tuple.make(
				s[0] * (plan.half[0] - (k === 0 ? 0 : cut)),
				s[1] * (plan.half[1] - (k === 1 ? 0 : cut)),
				s[2] * (plan.half[2] - (k === 2 ? 0 : cut))
			)
		}
		for (const k of AXES) {
			const i = Number.increment(k) % 3
			const j = (k + 2) % 3
			for (const q of SIGNS) {
				this.face(
					plan,
					[
						at(corner(k, -1, -1, q), k),
						at(corner(k, 1, -1, q), k),
						at(corner(k, 1, 1, q), k),
						at(corner(k, -1, 1, q), k)
					],
					0
				)
			}
			for (const a of SIGNS) {
				for (const c of SIGNS) {
					const from = corner(k, a, c, -1)
					const to = corner(k, a, c, 1)
					this.face(plan, [at(from, i), at(to, i), at(to, j), at(from, j)], 1)
				}
			}
		}
		forRange(0, 8, 1, i => {
			const s: Vec3 = [i % 2 === 0 ? -1 : 1, i % 4 < 2 ? -1 : 1, i < 4 ? -1 : 1]
			this.face(plan, [at(s, 0), at(s, 1), at(s, 2)], 1)
		})
	}

	// oxlint-disable-next-line eslint/max-params -- A block is its middle and its size; the town is written in rows of them.
	box(x: number, y: number, z: number, w: number, h: number, d: number, look: BoxOptions = {}) {
		const inner = tilted([x, y, z], look.rx ?? 0, look.ry ?? 0, look.rz ?? 0)
		const frame = within(this.frame, inner)
		const half: Vec3 = [w / 2, h / 2, d / 2]
		if (look.air !== true && Number.max(w, Number.max(h, d)) >= 0.35) {
			this.blocks[this.blocks.length] = {
				A: frame.y,
				N: frame.z,
				W: frame.x,
				c: frame.at,
				l: half[1],
				t: half[2],
				w: half[0]
			}
		}
		const plan: BoxPlan = {
			bevel: Number.min(look.bevel ?? 0.045, Number.min(w / 4, Number.min(h / 4, d / 4))),
			chips: Array.makeBy(8, () => (this.chance.r() < 0.16 ? this.chance.r(1.4, 3.2) : this.chance.r(0.7, 1.3))),
			frame,
			half,
			look,
			off: look.uv ?? [x + this.chance.r(0, 3), 0],
			sd: this.chance.r(),
			tint: look.tint ?? WHITE,
			y
		}
		if (look.bare !== true) this.edges(plan)
		this.faces(plan)
		return this
	}

	tube(path: readonly Vec3[], size: number | ((u: number) => number), look: RoundOptions = {}) {
		const n = look.n ?? 8
		const last = Number.decrement(path.length)
		const rings = Array.map(path, (p, i) => {
			const ahead = path[Number.min(last, Number.increment(i))] ?? p
			const behind = path[Number.max(0, Number.decrement(i))] ?? p
			const d = unit(sub(ahead, behind))
			const x = unit(cross(SIDEWAYS, d))
			return {at: p, r: Predicate.isNumber(size) ? size : size(i / last), x, y: cross(d, x)} satisfies Ring
		})
		const list = look.line === false ? this.flat : this.round
		const gone = MutableRef.make(0)
		forRange(0, last, 1, i => {
			const a = rings[i]
			const b = rings[Number.increment(i)]
			if (Predicate.isUndefined(a) || Predicate.isUndefined(b)) return
			const v = MutableRef.get(gone)
			const l = len(sub(b.at, a.at))
			const put = (ring: Ring, j: number, along: number) => {
				const t = (j / n) * TAU
				const out = add(mul(ring.x, Math.cos(t)), ring.y, Math.sin(t))
				list.put({
					edge: 0,
					hang: this.hang,
					n: turnBy(this.frame, out),
					p: placeBy(this.frame, add(ring.at, out, ring.r)),
					sd: 0.5,
					tint: look.tint ?? WHITE,
					uv: [(j / n) * ring.r * TAU, along]
				})
			}
			forRange(0, n, 1, j => {
				const k = Number.increment(j)
				put(a, j, v)
				put(b, k, v + l)
				put(b, j, v + l)
				put(a, j, v)
				put(a, k, v)
				put(b, k, v + l)
			})
			MutableRef.set(gone, v + l)
		})
		return this
	}

	ball(x: number, y: number, z: number, size: number, look: RoundOptions = {}) {
		const squash = look.sq ?? 1
		return this.tube(
			Array.makeBy(8, i => Tuple.make(x, y - Math.cos((i / 7) * Math.PI) * size * squash, z)),
			u => Number.max(0.002, Math.sin(u * Math.PI) * size),
			{n: 12, ...look}
		)
	}

	// A hard body from corners and faces, with a stroke along every fold sharper than `soft`.
	poly(
		corners: readonly Vec3[],
		faces: readonly (readonly number[])[],
		uv: (p: Vec3, n: Vec3) => Uv,
		look: PolyOptions = {}
	) {
		const middle = mul(
			Array.reduce(corners, HOME.at, (sum: Vec3, p) => add(sum, p)),
			1 / corners.length
		)
		// Each face draws its triangles and names its edges by the corners they join.
		const edges = Array.flatMap(faces, face => {
			const raw = Array.map(face, i => corners[i] ?? middle)
			const a = raw[0] ?? middle
			const bent = cross(sub(raw[1] ?? middle, a), sub(raw[2] ?? middle, a))
			const out = look.open === true || dot(bent, sub(a, middle)) >= 0
			const n = unit(out ? bent : mul(bent, -1))
			const points = out ? raw : Array.reverse(raw)
			const order = out ? face : Array.reverse(face)
			forRange(2, points.length, 1, i => {
				this.tri([points[0] ?? a, points[Number.decrement(i)] ?? a, points[i] ?? a], n, p => uv(p, n), look.tint, 0.35)
			})
			return Array.map(points, (p, i) => {
				const next = Number.increment(i) % points.length
				const from = order[i] ?? 0
				const to = order[next] ?? 0
				return {a: p, b: points[next] ?? p, key: `${Number.min(from, to)}-${Number.max(from, to)}`, n}
			})
		})
		const pen = look.pen ?? 1
		for (const met of Record.values(Array.groupBy(edges, edge => edge.key))) {
			const fold = met[0]
			const other = pipe(met, Array.drop(1), Array.last, Option.map(Struct.get('n')))
			const bend = Option.match(other, {onNone: Function.constant(0), onSome: n => dot(n, fold.n)})
			if (bend <= 0.995) {
				this.line(
					fold.a,
					fold.b,
					fold.n,
					Option.getOrElse(other, () => mul(fold.n, -1)),
					// Below 0: only when it is the outline.
					bend > (look.soft ?? 0.96) ? -pen : pen,
					fold.a[0] * 9 + fold.b[1] * 7 + 11
				)
			}
		}
		return this
	}

	// Rings of corners joined to one closed body.
	loft(rings: readonly (readonly Vec3[])[], uv: (p: Vec3, n: Vec3) => Uv, look: PolyOptions = {}) {
		const n = rings[0]?.length ?? 0
		const last = Number.decrement(rings.length)
		const sides = Array.flatMap(Array.range(0, Number.decrement(last)), i =>
			Array.makeBy(n, j => {
				const k = Number.increment(j) % n
				return [i * n + j, i * n + k, i * n + n + k, i * n + n + j]
			})
		)
		return this.poly(
			Array.flatten(rings),
			[...sides, Array.makeBy(n, Function.identity), Array.makeBy(n, j => last * n + j)],
			uv,
			look
		)
	}
}
