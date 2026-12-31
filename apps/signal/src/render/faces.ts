// The faces of the stone mesh by where they lie, for the marks that feet and weapons leave on them.
import {Array, MutableHashMap, Number, Option, pipe} from 'effect'

import {forRange, larger, smaller} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

// Side of one square in metres.
const CELL = 0.5
export type Terrain = {readonly indices: Uint8Array<ArrayBuffer>; readonly vertices: Uint8Array<ArrayBuffer>}

const edge = new Vec()
const side = new Vec()
const across = new Vec()
const point = new Vec()

export class Face {
	readonly a = new Vec()
	readonly b = new Vec()
	readonly c = new Vec()
	readonly normal = new Vec()

	// Which way it looks, on the side `out` points to. False for one without an area.
	turn(out: Vec) {
		this.normal.cross(edge.difference(this.b, this.a), side.difference(this.c, this.a))
		const length = this.normal.length()
		if (length < 1e-7) return false
		this.normal.scale((this.normal.dot(out) < 0 ? -1 : 1) / length)
		return true
	}

	private sideOf(a: Vec, b: Vec) {
		return across.cross(edge.difference(b, a), side.difference(point, a)).dot(this.normal)
	}

	hit(from: Vec, way: Vec, best: number) {
		const k = way.dot(this.normal)
		if (k > -0.05) return Infinity
		const distance = side.difference(this.a, from).dot(this.normal) / k
		if (!Number.between(distance, {maximum: best, minimum: 0})) return Infinity
		point.sum(from, way, distance)
		const x = this.sideOf(this.a, this.b)
		const y = this.sideOf(this.b, this.c)
		const z = this.sideOf(this.c, this.a)
		return smaller(x, smaller(y, z)) < -1e-9 && larger(x, larger(y, z)) > 1e-9 ? Infinity : distance
	}
}

// Every square under the box around three points.
function eachSquare(a: Vec, b: Vec, c: Vec, visit: (square: number) => void) {
	const near = Math.floor(smaller(a.z, smaller(b.z, c.z)) / CELL)
	const far = Number.increment(Math.floor(larger(a.z, larger(b.z, c.z)) / CELL))
	forRange(
		Math.floor(smaller(a.x, smaller(b.x, c.x)) / CELL),
		Number.increment(Math.floor(larger(a.x, larger(b.x, c.x)) / CELL)),
		// Far more to a row than there are.
		x => forRange(near, far, z => visit(x * 65_536 + z))
	)
}

// Reads the faces near a line, each once. Only their numbers are kept: there are some sixty thousand.
export class Grid {
	private readonly face = new Face()
	private readonly mesh: DataView
	private readonly order: Uint16Array
	// The last look that met each.
	private readonly seen: Uint32Array
	private readonly squares = MutableHashMap.empty<number, number[]>()
	private serial = 0

	constructor(terrain: Terrain) {
		this.order = new Uint16Array(terrain.indices.buffer, terrain.indices.byteOffset, terrain.indices.length / 2)
		this.mesh = new DataView(terrain.vertices.buffer, terrain.vertices.byteOffset, terrain.vertices.length)
		this.seen = new Uint32Array(this.order.length / 3)
		forRange(0, this.seen.length, nth => {
			if (!this.read(nth)) return
			eachSquare(this.face.a, this.face.b, this.face.c, square => {
				const faces = pipe(this.squares, MutableHashMap.get(square), Option.getOrElse(Array.empty<number>))
				faces[faces.length] = nth
				MutableHashMap.set(this.squares, square, faces)
			})
		})
	}

	private corner(out: Vec, k: number) {
		const at = (this.order[k] ?? 0) * 20
		out.put(
			this.mesh.getInt16(at, true) / 512,
			this.mesh.getInt16(at + 2, true) / 512,
			this.mesh.getInt16(at + 4, true) / 512
		)
		return at + 8
	}

	private read(nth: number) {
		const at = this.corner(this.face.a, nth * 3)
		this.corner(this.face.b, Number.increment(nth * 3))
		this.corner(this.face.c, nth * 3 + 2)
		return this.face.turn(
			point.put(this.mesh.getInt8(at), this.mesh.getInt8(Number.increment(at)), this.mesh.getInt8(at + 2))
		)
	}

	visit(a: Vec, b: Vec, see: (face: Face) => void) {
		this.serial += 1
		eachSquare(a, b, b, square => {
			for (const nth of Option.getOrUndefined(MutableHashMap.get(this.squares, square)) ?? []) {
				if (this.seen[nth] !== this.serial) {
					this.seen[nth] = this.serial
					this.read(nth)
					see(this.face)
				}
			}
		})
	}
}
