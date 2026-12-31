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
	readonly normal = new Vec()
	// The last look that met it.
	seen = 0
	readonly a: Vec
	readonly b: Vec
	readonly c: Vec

	constructor(a: Vec, b: Vec, c: Vec) {
		this.a = a
		this.b = b
		this.c = c
		this.normal.cross(edge.difference(b, a), side.difference(c, a))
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

// Reads the faces near a line, each once.
export class Grid {
	private readonly squares = MutableHashMap.empty<number, Face[]>()
	private serial = 0

	constructor(terrain: Terrain) {
		const order = new Uint16Array(terrain.indices.buffer, terrain.indices.byteOffset, terrain.indices.length / 2)
		const mesh = new DataView(terrain.vertices.buffer, terrain.vertices.byteOffset, terrain.vertices.length)
		function corner(k: number) {
			const at = (order[k] ?? 0) * 20
			return new Vec(
				mesh.getInt16(at, true) / 512,
				mesh.getInt16(at + 2, true) / 512,
				mesh.getInt16(at + 4, true) / 512
			)
		}
		forRange(0, order.length / 3, i => {
			const face = new Face(corner(i * 3), corner(Number.increment(i * 3)), corner(i * 3 + 2))
			const length = face.normal.length()
			if (length < 1e-7) return
			const at = (order[i * 3] ?? 0) * 20 + 8
			const out = new Vec(mesh.getInt8(at), mesh.getInt8(Number.increment(at)), mesh.getInt8(at + 2))
			face.normal.scale((face.normal.dot(out) < 0 ? -1 : 1) / length)
			eachSquare(face.a, face.b, face.c, square => {
				const faces = pipe(this.squares, MutableHashMap.get(square), Option.getOrElse(Array.empty<Face>))
				faces[faces.length] = face
				MutableHashMap.set(this.squares, square, faces)
			})
		})
	}

	visit(a: Vec, b: Vec, see: (face: Face) => void) {
		this.serial += 1
		eachSquare(a, b, b, square => {
			for (const face of Option.getOrUndefined(MutableHashMap.get(this.squares, square)) ?? []) {
				if (face.seen !== this.serial) {
					face.seen = this.serial
					see(face)
				}
			}
		})
	}
}
