// A crown travels as a centre, dye, seed and one of three sphere topologies.
// Its broken outline and each blade grow in the worker, not in the frame loop.
import {Array, Number, Predicate} from 'effect'

import {unsigned, xor} from '#render/dice.ts'
import {cross, minus, unit} from '#render/triple.ts'
import {clamp, ease, f32, f64, forRange, lerp, u32} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import type {Parcel} from '#rules/parcel.ts'

const WIDTH = 15
const VIOLET: Vec3 = [0.62, 0.42, 1.1]
const WARM: Vec3 = [1.32, 1.16, 0.8]
const ZERO: Vec3 = [0, 0, 0]

function hash(i: number, j: number, k: number) {
	const h = Math.imul(Math.imul(i, 374_761_393) + Math.imul(j, 668_265_263) + Math.imul(k, 1_274_126_177), 1)
	const mixed = Math.imul(xor(h, Math.floor(unsigned(h) / 8192)), 1_274_126_177)
	return unsigned(xor(mixed, Math.floor(unsigned(mixed) / 65_536))) / 4_294_967_296
}

function noise(x: number, z: number, seed: number) {
	const i = Math.floor(x)
	const j = Math.floor(z)
	const u = ease(x - i)
	const v = ease(z - j)
	const left = lerp(hash(i, j, seed), hash(Number.increment(i), j, seed), u)
	const right = lerp(hash(i, Number.increment(j), seed), hash(Number.increment(i), Number.increment(j), seed), u)
	return Number.decrement(lerp(left, right, v) * 2)
}

// Unshuffle the fields of a run of packed records. A short reference copies
// the same field of a preceding record (shared points, normals and colours).
function columns(source: Parcel, width: number) {
	const encoded = source.bytes()
	const count = encoded.length / width
	const out = new Uint8Array(encoded.length)
	forRange(0, width, j => {
		forRange(0, count, i => {
			out[i * width + j] = encoded[j * count + i] ?? 0
		})
	})
	return out.buffer
}

function records(source: Parcel, width: number) {
	const refs = columns(source, width / 4)
	const words = new Uint32Array(columns(source, width))
	const hops = new Uint8Array(refs)
	forRange(0, hops.length, i => {
		const n = hops[i] ?? 0
		if (n > 0) words[i] = u32(words, i - (n * width) / 4)
	})
	return words.buffer
}

function point(row: Float64Array, at: number) {
	return [f64(row, at), f64(row, Number.increment(at)), f64(row, at + 2)] satisfies Vec3
}

class Sphere {
	readonly faces: Uint8Array
	readonly axes: readonly Vec3[]
	constructor(source: Parcel) {
		const raw = source.doubles()
		this.axes = Array.makeBy(raw.length / 3, i => point(raw, i * 3))
		this.faces = source.bytes()
	}
}

class Corners {
	readonly data: Uint8Array<ArrayBuffer>
	private readonly words: Uint32Array
	private readonly floats: Float32Array
	index = 0
	constructor(size: number) {
		this.data = new Uint8Array(size)
		this.words = new Uint32Array(this.data.buffer)
		this.floats = new Float32Array(this.data.buffer)
	}
	write(p: Vec3, n: Vec3, dye: Vec3, shade: number, mat: number) {
		const i = this.index * 8
		this.floats[i] = p[0]
		this.floats[Number.increment(i)] = p[1]
		this.floats[i + 2] = p[2]
		this.data[i * 4 + 12] = Number.round(n[0] * 127, 0)
		this.data[i * 4 + 13] = Number.round(n[1] * 127, 0)
		this.data[i * 4 + 14] = Number.round(n[2] * 127, 0)
		this.floats[i + 4] = p[0] * 0.8 + p[1] * 0.5
		this.floats[i + 5] = p[2] * 0.8 + p[1] * 0.6
		this.data[i * 4 + 24] = Number.round(clamp(dye[0] / 1.275) * 255, 0)
		this.data[i * 4 + 25] = Number.round(clamp(dye[1] / 1.275) * 255, 0)
		this.data[i * 4 + 26] = Number.round(clamp(dye[2] / 1.275) * 255, 0)
		this.data[i * 4 + 27] = Number.round(shade * 255, 0)
		this.words[i + 7] = mat
		this.index = Number.increment(this.index)
	}
	underside(p: Vec3, mat: number) {
		const pos = this.index * 8
		this.write(p, [0, -1, 0], [0.05, 0.035, 0.08], 0, mat + 2048)
		this.floats[pos + 4] = 0
		this.floats[pos + 5] = 0
	}
}

class Crown {
	private readonly centre: Vec3
	private readonly tint: Vec3
	private readonly radius: number
	private readonly seed: number
	private readonly flat: number
	private readonly rim: number
	private readonly mat: number
	private readonly dark: number
	private readonly bare: boolean
	constructor(rows: Float64Array, i: number) {
		this.centre = point(rows, Number.increment(i))
		this.radius = f64(rows, i + 4)
		this.seed = f64(rows, i + 5)
		this.tint = point(rows, i + 6)
		this.mat = f64(rows, i + 9)
		this.dark = f64(rows, i + 10)
		this.rim = f64(rows, i + 12)
		this.bare = f64(rows, i + 13) !== 0
		this.flat = f64(rows, i + 14)
	}
	private paint(d: Vec3, r: number) {
		const y = d[1] < -0.3 ? -0.3 + (d[1] + 0.3) * 0.45 : d[1]
		return [this.centre[0] + d[0] * r, this.centre[1] + y * r * this.flat, this.centre[2] + d[2] * r] satisfies Vec3
	}
	private length(d: Vec3, j: number) {
		const wave = noise(d[0] * 1.9 + d[1] * 1.3 + this.seed * 3.1, d[2] * 1.9 - d[1] * 1.1 + this.seed * 1.7, 301)
		return this.radius * (1 + 0.18 * wave + 0.055 * (hash(this.seed, j, 302) - 0.5))
	}
	grow(out: Corners, sphere: Sphere) {
		const radii = Array.map(sphere.axes, (d, j) => this.length(d, j))
		const points = Array.map(sphere.axes, (d, j) => this.paint(d, radii[j] ?? 0))
		forRange(0, sphere.faces.length / 3, j => {
			const a = points[sphere.faces[j * 3] ?? 0] ?? ZERO
			const b = points[sphere.faces[Number.increment(j * 3)] ?? 0] ?? ZERO
			const c = points[sphere.faces[j * 3 + 2] ?? 0] ?? ZERO
			const normal = unit(cross(minus(b, a), minus(c, a)))
			const tone = 0.84 + 0.2 * hash(this.seed, Math.floor(j / 4), 304) + 0.1 * hash(this.seed, j, 304)
			forRange(j * 3, j * 3 + 3, k => {
				const i = sphere.faces[k] ?? 0
				const d = sphere.axes[i] ?? ZERO
				const n = unit([d[0] * 0.92 + normal[0] * 0.22, d[1] * 0.92 + normal[1] * 0.22, d[2] * 0.92 + normal[2] * 0.22])
				const up = clamp(0.5 + d[1] * 0.6)
				const hue = (channel: number) =>
					lerp(VIOLET[channel] ?? 0, (this.tint[channel] ?? 0) * (WARM[channel] ?? 0), up) * tone
				out.write(points[i] ?? ZERO, n, [hue(0), hue(1), hue(2)], 0.55 + 0.45 * clamp(d[1] * 1.6 + 0.9), this.mat)
			})
		})
		if (!this.bare) {
			Array.forEach(sphere.axes, (d, j) => {
				out.underside(this.paint(d, (radii[j] ?? 0) + this.rim * (0.2 + 2.1 * hash(this.seed, j, 303))), this.dark)
			})
		}
	}
}

export function grove(source: Parcel) {
	const out = new Corners(u32(source.words(), 0))
	const rows = source.doubles()
	const spheres = rows.byteLength > 0 ? Array.makeBy(3, () => new Sphere(source)) : []
	const bare = new Uint8Array(records(source, 32))
	const read = {at: 0}
	forRange(0, rows.length / WIDTH, n => {
		const i = n * WIDTH
		const at = f64(rows, i)
		const end = read.at + (at - out.index) * 32
		out.data.set(bare.subarray(read.at, end), out.index * 32)
		read.at = end
		out.index = at
		const sphere = spheres[f64(rows, i + 11)]
		if (Predicate.isNotUndefined(sphere)) new Crown(rows, i).grow(out, sphere)
	})
	out.data.set(bare.subarray(read.at), out.index * 32)
	const index = new Uint32Array(columns(source, 4))
	forRange(1, index.length, i => {
		index[i] = u32(index, i) + u32(index, Number.decrement(i))
	})
	return {index, vertex: out.data}
}

export function patches(source: Parcel, kind: string, origin: Vec3) {
	if (kind !== 'grass') return kind === 'pen' ? records(source, 56) : columns(source, 32)
	const places = new Int32Array(columns(source, 16))
	const y = new Float32Array(places.buffer)
	const border = new Float32Array(columns(source, 32))
	const out = new Float32Array(places.length * 2)
	const next = {at: 0}
	forRange(0, places.length / 4, i => {
		const k = places[i * 4] ?? 0
		if (k === 0) {
			out.set(border.subarray(next.at, next.at + 8), i * 8)
			next.at += 8
			return
		}
		const x = places[Number.increment(i * 4)] ?? 0
		const z = places[i * 4 + 2] ?? 0
		const a = x + origin[0]
		const b = z + origin[2]
		const lush = clamp(0.55 + 0.7 * noise(a / 3.1, b / 3.1, 71))
		out[i * 8] = x + hash(k, 1, 73)
		out[Number.increment(i * 8)] = f32(y, i * 4 + 3)
		out[i * 8 + 2] = z + hash(k, 2, 73)
		out[i * 8 + 3] = (0.22 + 0.34 * hash(k, 4, 73)) * (0.7 + 0.6 * lush)
		out[i * 8 + 4] = hash(k, 5, 73) * 6.283
		out[i * 8 + 5] = -0.1 + 0.5 * hash(k, 6, 73)
		out[i * 8 + 6] = 0.021 * (0.8 + 0.6 * hash(k, 7, 73))
		out[i * 8 + 7] = hash(k, 8, 73) * (noise(a / 2.6, b / 2.6, 77) > 0.4 ? 1 : 0.938)
	})
	return out
}
