// Index the stone mesh once for marks left by feet and weapons.
import {Number} from 'effect'

import {f32, forRange, larger, smaller, u32} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

// Side of one square in metres.
const CELL = 0.5
// Three corners and the normal.
const WIDTH = 12
export type Terrain = {readonly indices: Uint8Array<ArrayBuffer>; readonly vertices: Uint8Array<ArrayBuffer>}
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

// An empty index.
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

export function indexFaces(terrain: Terrain): Faces {
	const index = new Uint16Array(terrain.indices.buffer, terrain.indices.byteOffset, terrain.indices.length / 2)
	const points = new Int16Array(terrain.vertices.buffer, terrain.vertices.byteOffset, terrain.vertices.length / 2)
	const bytes = new Int8Array(terrain.vertices.buffer, terrain.vertices.byteOffset, terrain.vertices.length)
	const origin: Vec3 = [0, 0, 0]
	function vertex(out: Vec, i: number) {
		const at = i * 10
		out.put((points[at] ?? 0) / 512, (points[Number.increment(at)] ?? 0) / 512, (points[at + 2] ?? 0) / 512)
	}
	const room = new Float32Array((index.length / 3) * WIDTH)
	const filled = {at: 0}
	const face = new Face()
	const sign = new Vec()
	forRange(0, index.length / 3, i => {
		const a = index[i * 3] ?? 0
		vertex(face.a, a)
		vertex(face.b, index[Number.increment(i * 3)] ?? 0)
		vertex(face.c, index[i * 3 + 2] ?? 0)
		const normal = a * 20 + 8
		if (!face.orient(sign.put(bytes[normal] ?? 0, bytes[Number.increment(normal)] ?? 0, bytes[normal + 2] ?? 0))) return
		room.set([face.a.x, face.a.y, face.a.z, face.b.x, face.b.y, face.b.z, face.c.x, face.c.y, face.c.z], filled.at)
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
