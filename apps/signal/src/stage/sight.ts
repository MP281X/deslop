// How far one can see: the drawn walls themselves, not a second guess at them.
import {Number, Option} from 'effect'

import type {Drawing} from './drawing.ts'

import {plus, times, within} from '#people/vectors.ts'
import type {Frame} from '#people/vectors.ts'
import {forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const CELL = 1.4
// A corner and the two edges that leave it.
const FACE = 9
// Everything a camera or a blade can reach, in metres; what is drawn beyond it blocks nothing.
const LOW: Vec3 = [-12, -2.3, -74]
const HIGH: Vec3 = [32, 8, 8]
const FIRST: Vec3 = [Math.floor(LOW[0] / CELL), Math.floor(LOW[1] / CELL), Math.floor(LOW[2] / CELL)]
const CELLS: Vec3 = [
	Number.increment(Math.floor(HIGH[0] / CELL) - FIRST[0]),
	Number.increment(Math.floor(HIGH[1] / CELL) - FIRST[1]),
	Number.increment(Math.floor(HIGH[2] / CELL) - FIRST[2])
]

// Every cell between two corners.
function forCells(low: Vec3, high: Vec3, visit: (cell: number) => void) {
	const from = [
		Number.max(0, Math.floor(low[0] / CELL) - FIRST[0]),
		Number.max(0, Math.floor(low[1] / CELL) - FIRST[1]),
		Number.max(0, Math.floor(low[2] / CELL) - FIRST[2])
	] as const
	const to = [
		Number.min(CELLS[0], Number.increment(Math.floor(high[0] / CELL) - FIRST[0])),
		Number.min(CELLS[1], Number.increment(Math.floor(high[1] / CELL) - FIRST[1])),
		Number.min(CELLS[2], Number.increment(Math.floor(high[2] / CELL) - FIRST[2]))
	] as const
	forRange(from[0], to[0], i => {
		forRange(from[1], to[1], j => {
			const row = (i * CELLS[1] + j) * CELLS[2]
			forRange(row + from[2], row + to[2], visit)
		})
	})
}

function atLeast(one: Vec3, two: Vec3) {
	return [Number.max(one[0], two[0]), Number.max(one[1], two[1]), Number.max(one[2], two[2])] satisfies Vec3
}

function atMost(one: Vec3, two: Vec3) {
	return [Number.min(one[0], two[0]), Number.min(one[1], two[1]), Number.min(one[2], two[2])] satisfies Vec3
}

function cornerOf(solids: Drawing['solids'], index: number) {
	const at = (solids.index[index] ?? 0) * 3
	return [
		solids.position[at] ?? 0,
		solids.position[Number.increment(at)] ?? 0,
		solids.position[at + 2] ?? 0
	] satisfies Vec3
}

export class Sight {
	private count = 0
	private readonly faces: Float32Array
	private far = 1
	private readonly inCell: Int32Array
	private look = 0
	private met = -1
	private moving = 0
	// The look that last tried a triangle, so one that lies in several cells is tried once.
	private readonly seen: Uint32Array
	// Where the triangles of each cell begin.
	private readonly starts = new Int32Array(Number.increment(CELLS[0] * CELLS[1] * CELLS[2]))

	constructor(solids: Drawing['solids']) {
		this.faces = new Float32Array(solids.index.length * 3 + FACE * 12)
		forRange(0, solids.index.length / 3, triangle => {
			this.add(solids, triangle * 3)
		})
		this.seen = new Uint32Array(this.count)
		forRange(0, this.count, face => {
			this.cellsOf(face, cell => {
				this.starts[Number.increment(cell)] = Number.increment(this.starts[Number.increment(cell)] ?? 0)
			})
		})
		forRange(1, this.starts.length, cell => {
			this.starts[cell] = (this.starts[cell] ?? 0) + (this.starts[Number.decrement(cell)] ?? 0)
		})
		this.inCell = new Int32Array(this.starts[Number.decrement(this.starts.length)] ?? 0)
		const next = Int32Array.from(this.starts)
		forRange(0, this.count, face => {
			this.cellsOf(face, cell => {
				const at = next[cell] ?? 0
				this.inCell[at] = face
				next[cell] = Number.increment(at)
			})
		})
	}

	// Keeps a triangle that lies near enough to matter.
	private add(solids: Drawing['solids'], index: number) {
		const [a, b, c] = [
			cornerOf(solids, index),
			cornerOf(solids, Number.increment(index)),
			cornerOf(solids, index + 2)
		] as const
		const low = atMost(a, atMost(b, c))
		const high = atLeast(a, atLeast(b, c))
		if (
			high[0] < LOW[0] ||
			low[0] > HIGH[0] ||
			high[1] < LOW[1] ||
			low[1] > HIGH[1] ||
			high[2] < LOW[2] ||
			low[2] > HIGH[2]
		) {
			return
		}
		this.faces.set(
			[...a, b[0] - a[0], b[1] - a[1], b[2] - a[2], c[0] - a[0], c[1] - a[1], c[2] - a[2]],
			this.count * FACE
		)
		this.count = Number.increment(this.count)
	}

	private number(at: number) {
		return this.faces[at] ?? 0
	}

	private numbers(face: number, from: number) {
		const at = face * FACE + from
		return [this.number(at), this.number(Number.increment(at)), this.number(at + 2)] satisfies Vec3
	}

	private cellsOf(face: number, visit: (cell: number) => void) {
		const [a, u, v] = [this.numbers(face, 0), this.numbers(face, 3), this.numbers(face, 6)] as const
		const b: Vec3 = [a[0] + u[0], a[1] + u[1], a[2] + u[2]]
		const c: Vec3 = [a[0] + v[0], a[1] + v[1], a[2] + v[2]]
		const low = atMost(a, atMost(b, c))
		const high = atLeast(a, atLeast(b, c))
		// A little wider, as an edge that was rounded may have left its cell.
		forCells(
			atLeast(LOW, [low[0] - 0.001, low[1] - 0.001, low[2] - 0.001]),
			atMost(HIGH, [high[0] + 0.001, high[1] + 0.001, high[2] + 0.001]),
			visit
		)
	}

	// Twelve triangles for the moving panel. Only sword casts see them; the camera
	// can still swing around both fighters and the static grid never has to be rebuilt.
	panel(door: Option.Option<Frame>) {
		this.moving = 0
		Option.map(door, frame => {
			const lo = within(frame, -0.88, -1.285, -0.15)
			const hi = within(frame, 0.88, 1.285, 0.31)
			const x = times(frame.x, 1.76)
			const y = times(frame.y, 2.57)
			const z = times(frame.z, 0.46)
			const side = (a: Vec3, u: Vec3, v: Vec3) => {
				const b = plus(plus(a, u), v)
				this.faces.set([...a, ...u, ...v, ...b, ...times(u, -1), ...times(v, -1)], (this.count + this.moving) * FACE)
				this.moving += 2
			}
			function pair(u: Vec3, v: Vec3) {
				side(lo, u, v)
				side(hi, times(u, -1), times(v, -1))
			}
			pair(x, y)
			pair(x, z)
			pair(y, z)
		})
	}

	// How much of the way from one point to another is free, from 0 to 1.
	test(from: Vec3, to: Vec3) {
		this.look = Number.increment(this.look)
		this.far = 1
		this.met = -1
		const way: Vec3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]]
		forCells(atMost(from, to), atLeast(from, to), cell => {
			forRange(this.starts[cell] ?? 0, this.starts[Number.increment(cell)] ?? 0, index => {
				const face = this.inCell[index] ?? 0
				if (this.seen[face] === this.look) return
				this.seen[face] = this.look
				this.meet(from, way, face)
			})
		})
		forRange(this.count, this.count + this.moving, face => {
			this.meet(from, way, face)
		})
		return this.far
	}

	// The triangle the last look met, as its corner and its two edges.
	get face() {
		if (this.met < 0) return Option.none()
		return Option.some([this.numbers(this.met, 0), this.numbers(this.met, 3), this.numbers(this.met, 6)] as const)
	}

	private meet(from: Vec3, way: Vec3, face: number) {
		const at = face * FACE
		const px = this.number(at + 3)
		const py = this.number(at + 4)
		const pz = this.number(at + 5)
		const qx = this.number(at + 6)
		const qy = this.number(at + 7)
		const qz = this.number(at + 8)
		const rx = way[1] * qz - way[2] * qy
		const ry = way[2] * qx - way[0] * qz
		const rz = way[0] * qy - way[1] * qx
		const flat = px * rx + py * ry + pz * rz
		if (Math.abs(flat) < 1e-8) return
		const dx = from[0] - this.number(at)
		const dy = from[1] - this.number(Number.increment(at))
		const dz = from[2] - this.number(at + 2)
		const s = (dx * rx + dy * ry + dz * rz) / flat
		if (!Number.between(s, {maximum: 1, minimum: 0})) return
		const ax = dy * pz - dz * py
		const ay = dz * px - dx * pz
		const az = dx * py - dy * px
		const t = (way[0] * ax + way[1] * ay + way[2] * az) / flat
		if (t < 0 || s + t > 1) return
		const far = (qx * ax + qy * ay + qz * az) / flat
		if (far < 0 || far >= this.far) return
		this.far = far
		this.met = face
	}
}
