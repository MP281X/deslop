// The triangles of the land that can be walked on or struck, by the square metre
// quarter they cover. Indexed in the worker, so the first footstep on a new
// stretch waits for nothing.
import {Number} from 'effect'

import {f32, forRange, larger, smaller, u32} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

// Side of one square in metres.
const CELL = 2
// Three corners and the normal.
const WIDTH = 12
// One vertex of the land in numbers and in bytes.
const VERTEX = 8

export type Faces = {
	readonly columns: number
	readonly depth: number
	readonly ids: Uint32Array<ArrayBuffer>
	readonly left: number
	readonly near: number
	readonly origin: Vec3
	readonly rows: Float32Array<ArrayBuffer>
	// Where the triangles of each square start in `ids`, one more than there are squares.
	readonly starts: Uint32Array<ArrayBuffer>
}

// Made anew each time: its buffers move out of the worker with it.
export function noFaces(): Faces {
	return {
		columns: 0,
		depth: 0,
		ids: new Uint32Array(),
		left: 0,
		near: 0,
		origin: [0, 0, 0],
		rows: new Float32Array(),
		starts: new Uint32Array(1)
	}
}

function cell(metres: number) {
	return Math.floor(metres / CELL)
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

function place(rows: Float32Array, at: number, origin: Vec3, p: Vec) {
	p.put(f32(rows, at) + origin[0], f32(rows, Number.increment(at)) + origin[1], f32(rows, at + 2) + origin[2])
}

function read(faces: Faces, i: number, face: Face) {
	const at = i * WIDTH
	place(faces.rows, at, faces.origin, face.a)
	place(faces.rows, at + 3, faces.origin, face.b)
	place(faces.rows, at + 6, faces.origin, face.c)
	face.normal.put(f32(faces.rows, at + 9), f32(faces.rows, at + 10), f32(faces.rows, at + 11))
}

export function indexFaces(vertex: Uint8Array<ArrayBuffer>, index: Uint32Array, origin: Vec3): Faces {
	const points = new Float32Array(vertex.buffer)
	const words = new Uint32Array(vertex.buffer)
	const bytes = new Int8Array(vertex.buffer)
	const room = new Float32Array((index.length / 3) * WIDTH)
	const filled = {at: 0}
	const face = new Face()
	const sign = new Vec()
	forRange(0, index.length / 3, i => {
		const a = u32(index, i * 3) * VERTEX
		const b = u32(index, Number.increment(i * 3)) * VERTEX
		const c = u32(index, i * 3 + 2) * VERTEX
		// What the wind moves carries its sway in the last three bytes: nobody stands on it.
		if (u32(words, a + 7) > 255) return
		const first = a * 4
		place(points, a, origin, face.a)
		place(points, b, origin, face.b)
		place(points, c, origin, face.c)
		if (larger(face.a.y, larger(face.b.y, face.c.y)) < -0.25) return
		if (!face.orient(sign.put(bytes[first + 12] ?? 0, bytes[first + 13] ?? 0, bytes[first + 14] ?? 0))) return
		room.set(points.subarray(a, a + 3), filled.at)
		room.set(points.subarray(b, b + 3), filled.at + 3)
		room.set(points.subarray(c, c + 3), filled.at + 6)
		room[filled.at + 9] = face.normal.x
		room[filled.at + 10] = face.normal.y
		room[filled.at + 11] = face.normal.z
		filled.at += WIDTH
	})
	const rows = new Float32Array(room.subarray(0, filled.at))
	const count = rows.length / WIDTH
	if (count === 0) return noFaces()
	const boxes = new Int32Array(count * 4)
	const all = {far: -Infinity, left: Infinity, near: Infinity, right: -Infinity}
	const flat = {...noFaces(), origin, rows}
	forRange(0, count, i => {
		read(flat, i, face)
		const left = cell(smaller(face.a.x, smaller(face.b.x, face.c.x)))
		const right = cell(larger(face.a.x, larger(face.b.x, face.c.x)))
		const near = cell(smaller(face.a.z, smaller(face.b.z, face.c.z)))
		const far = cell(larger(face.a.z, larger(face.b.z, face.c.z)))
		boxes.set([left, right, near, far], i * 4)
		all.left = smaller(all.left, left)
		all.right = larger(all.right, right)
		all.near = smaller(all.near, near)
		all.far = larger(all.far, far)
	})
	const columns = Number.increment(all.right - all.left)
	const depth = Number.increment(all.far - all.near)
	const starts = new Uint32Array(Number.increment(columns * depth))
	function each(see: (square: number, i: number) => void) {
		forRange(0, count, i => {
			forRange(boxes[i * 4] ?? 0, Number.increment(boxes[Number.increment(i * 4)] ?? 0), x => {
				forRange(boxes[i * 4 + 2] ?? 0, Number.increment(boxes[i * 4 + 3] ?? 0), z => {
					see(x - all.left + (z - all.near) * columns, i)
				})
			})
		})
	}
	each(square => {
		starts[Number.increment(square)] = Number.increment(u32(starts, Number.increment(square)))
	})
	forRange(1, starts.length, i => {
		starts[i] = u32(starts, i) + u32(starts, Number.decrement(i))
	})
	const next = new Uint32Array(starts)
	const ids = new Uint32Array(u32(starts, Number.decrement(starts.length)))
	each((square, i) => {
		ids[u32(next, square)] = i
		next[square] = Number.increment(u32(next, square))
	})
	return {columns, depth, ids, left: all.left, near: all.near, origin, rows, starts}
}

// Reads the faces near a line, each once.
export class Grid {
	private readonly faces: Faces
	private readonly touched: Uint32Array
	private readonly face = new Face()
	private serial = 0
	constructor(faces: Faces) {
		this.faces = faces
		this.touched = new Uint32Array(faces.rows.length / WIDTH)
	}
	private square(at: number, see: (face: Face) => void) {
		forRange(u32(this.faces.starts, at), u32(this.faces.starts, Number.increment(at)), j => {
			const i = u32(this.faces.ids, j)
			if (this.touched[i] === this.serial) return
			this.touched[i] = this.serial
			read(this.faces, i, this.face)
			see(this.face)
		})
	}
	visit(a: Vec, b: Vec, see: (face: Face) => void) {
		this.serial = Number.increment(this.serial)
		const near = larger(0, cell(smaller(a.z, b.z)) - this.faces.near)
		const far = smaller(this.faces.depth, Number.increment(cell(larger(a.z, b.z)) - this.faces.near))
		forRange(
			larger(0, cell(smaller(a.x, b.x)) - this.faces.left),
			smaller(this.faces.columns, Number.increment(cell(larger(a.x, b.x)) - this.faces.left)),
			x => forRange(near, far, z => this.square(x + z * this.faces.columns, see))
		)
	}
}
