// A city's collision plan. The street runs under stoops and terraces; the
// triangles that carry the feet do not themselves become movement walls.
import {Array, Function, MutableHashMap, Number, Option, Predicate, pipe} from 'effect'

import {exactCos, exactHypot, exactSin} from './exact.ts'
import {STEP_HEIGHT} from './land.ts'
import type {Land, LandStart, Ride, Encounter} from './land.ts'
import {atNum, forRange, isFiniteNumber, larger, nearbyCells, smaller} from './math.ts'
import {Parcel} from './parcel.ts'
import {Road} from './road.ts'
import {makeBox, makePost} from './solid.ts'
import type {Solid} from './solid.ts'
import type {Vec} from './vector.ts'

const EMPTY = -1e6
const SIDE = 6
const WALL = 12
const FACE = 14
const EAVE = 8

function key(i: number, j: number) {
	return (i + 4096) * 8192 + j + 4096
}

class Facet {
	readonly x0: number
	readonly x1: number
	readonly z0: number
	readonly z1: number
	readonly deep: number
	readonly opens: boolean
	readonly tile: boolean
	readonly slick: boolean
	private readonly ax: number
	private readonly az: number
	private readonly base: number
	private readonly a: number
	private readonly b: number
	private readonly c: number
	private readonly d: number
	private readonly e: number
	private readonly f: number
	constructor(rows: Float64Array | Float32Array, at: number) {
		this.ax = atNum(rows, at + 6)
		this.az = atNum(rows, at + 7)
		this.base = atNum(rows, at + 5)
		this.deep = atNum(rows, at + 4)
		this.opens = atNum(rows, at + 2) > 0
		this.tile = atNum(rows, Number.increment(at)) === 2
		this.slick = atNum(rows, Number.increment(at)) > 0 && exactHypot(this.ax, this.az) > 0.67
		this.a = atNum(rows, at + 8)
		this.b = atNum(rows, at + 9)
		this.c = atNum(rows, at + 10)
		this.d = atNum(rows, at + 11)
		this.e = atNum(rows, at + 12)
		this.f = atNum(rows, at + 13)
		this.x0 = smaller(this.a, smaller(this.c, this.e))
		this.x1 = larger(this.a, larger(this.c, this.e))
		this.z0 = smaller(this.b, smaller(this.d, this.f))
		this.z1 = larger(this.b, larger(this.d, this.f))
	}
	top(x: number, z: number) {
		return this.base + this.ax * x + this.az * z
	}
	over(x: number, z: number, margin: number) {
		const ab = (this.c - this.a) * (z - this.b) - (this.d - this.b) * (x - this.a)
		const bc = (this.e - this.c) * (z - this.d) - (this.f - this.d) * (x - this.c)
		const ca = (this.a - this.e) * (z - this.f) - (this.b - this.f) * (x - this.e)
		return smaller(ab, smaller(bc, ca)) >= -margin || larger(ab, larger(bc, ca)) <= margin
	}
}

class Wall {
	readonly x: number
	readonly z: number
	readonly y0: number
	readonly y1: number
	readonly edge: boolean
	readonly far: number
	private readonly hx: number
	private readonly hz: number
	private readonly a: number
	private readonly radius: number
	private readonly c: number
	private readonly s: number
	private readonly name: string
	private body = Option.none<Solid>()
	private seen = 0
	constructor(rows: Float64Array, at: number, names: readonly string[]) {
		this.name = names[atNum(rows, at)] ?? 'wall'
		this.edge = atNum(rows, Number.increment(at)) !== 0
		this.x = atNum(rows, at + 4)
		this.z = atNum(rows, at + 5)
		this.y0 = atNum(rows, at + 6)
		this.y1 = atNum(rows, at + 7)
		this.radius = atNum(rows, at + 8)
		this.hx = atNum(rows, at + 9)
		this.hz = atNum(rows, at + 10)
		this.a = atNum(rows, at + 11)
		this.c = exactCos(this.a)
		this.s = exactSin(this.a)
		this.far = this.radius > 0 ? this.radius : exactHypot(this.hx, this.hz)
	}
	over(x: number, z: number) {
		const dx = x - this.x
		const dz = z - this.z
		return this.radius > 0
			? dx * dx + dz * dz < this.radius * this.radius
			: Math.abs(dx * this.c + dz * this.s) < this.hx && Math.abs(-dx * this.s + dz * this.c) < this.hz
	}
	visit(query: number, x: number, z: number, r: number, found: Solid[]) {
		if (this.seen === query) return
		this.seen = query
		if (exactHypot(this.x - x, this.z - z) < r + this.far) {
			const result: Solid[] = found
			result[result.length] = this.solid
		}
	}
	get solid() {
		return Option.getOrElse(this.body, () => {
			const base = {name: this.name, x: this.x, y0: this.y0, y1: this.y1, z: this.z}
			const solid =
				this.radius > 0 ? makePost({...base, r: this.radius}) : makeBox({...base, a: this.a, hx: this.hx, hz: this.hz})
			this.body = Option.some(solid)
			return solid
		})
	}
}

class Cell {
	readonly faces = Array.empty<Facet>()
	readonly rocks = Array.empty<Facet>()
	readonly walls = Array.empty<Wall>()

	ground(x: number, z: number, soil: number) {
		const best = {h: soil}
		for (const face of this.rocks) {
			if (face.over(x, z, 0)) best.h = larger(best.h, face.top(x, z))
		}
		return best.h
	}
	height(x: number, z: number, ceiling: number) {
		const best = {h: EMPTY}
		for (const face of this.faces) {
			const top = face.top(x, z)
			if (
				top > best.h &&
				(top <= ceiling || (face.deep > 0.6 && top - face.deep < ceiling)) &&
				face.over(x, z, 0.002)
			) {
				best.h = top
			}
		}
		for (const wall of this.walls) {
			if (!wall.edge && wall.y1 > best.h && wall.y1 <= ceiling && wall.over(x, z)) best.h = wall.y1
		}
		return best.h
	}
	slick(x: number, z: number, y: number) {
		const best = {h: EMPTY, slick: false}
		for (const face of this.faces) {
			const top = face.top(x, z)
			if (top > best.h && top <= y && face.over(x, z, 0.002)) {
				best.h = top
				best.slick = face.slick
			}
		}
		if (
			!best.slick ||
			Array.some(this.faces, face => face.tile && Math.abs(face.top(x, z) - y) < 0.3 && face.over(x, z, 0.002))
		) {
			return false
		}
		return !Array.some(this.walls, wall => !wall.edge && wall.y1 > best.h && wall.y1 <= y && wall.over(x, z))
	}
	// Never let the body walk sideways into the earth beneath a slope.
	blocked(x: number, z: number, h: number) {
		for (const face of this.faces) {
			const top = face.top(x, z)
			if (!face.opens && top > h + 0.36 && top < h + 2.2 && face.over(x, z, 0)) return true
		}
		return false
	}
}

// Use the very diagonal the ground is drawn with, not bilinear interpolation.
// A triangle that touches open sea has no floor.
class Heights {
	private readonly x0: number
	private readonly z0: number
	private readonly width: number
	private readonly height: number
	private readonly samples: Float32Array
	constructor(plan: Parcel) {
		const bounds = plan.doubles()
		this.x0 = atNum(bounds, 0)
		this.z0 = atNum(bounds, 1)
		this.width = atNum(bounds, 2)
		this.height = atNum(bounds, 3)
		this.samples = plan.floats()
	}
	ground(x: number, z: number) {
		const u = x - this.x0
		const v = z - this.z0
		const i = Math.floor(u)
		const j = Math.floor(v)
		if (i < 0 || j < 0 || i > this.width - 2 || j > this.height - 2) return EMPTY
		const a = u - i
		const b = v - j
		const k = j * this.width + i
		const right = atNum(this.samples, Number.increment(k))
		const bottom = atNum(this.samples, k + this.width)
		const base = atNum(this.samples, a + b < 1 ? k : Number.increment(k + this.width))
		const h =
			a + b < 1
				? base + (right - base) * a + (bottom - base) * b
				: base + (bottom - base) * (1 - a) + (right - base) * (1 - b)
		return isFiniteNumber(h) ? h : EMPTY
	}
}
export class City implements Land {
	readonly start: LandStart
	private readonly eaves: readonly Solid[]
	private readonly cells = MutableHashMap.empty<number, Cell>()
	// Ground rays usually ask about the same six-metre cell many times in succession.
	private lastKey = Infinity
	private lastCell = Option.none<Cell>()
	private query = 0
	private readonly soil: Heights
	private readonly exits: Uint8Array
	readonly road: Road
	readonly encounters: readonly Encounter[]
	back(at: Vec) {
		return this.road.line.back(at, (x, z) => this.floor(x, z, 1e9))
	}
	tick(n: number) {
		this.road.works.tick(n)
	}
	sweep(at: Vec, alt: number) {
		this.road.sweep(at, alt)
	}
	ride(at: {readonly x: number; readonly y: number; readonly z: number}, out: Ride) {
		return this.road.ride(at.x, at.y, at.z, this.ground(at.x, at.z), out)
	}
	readonly water = Function.constant(0)
	constructor(buffer: ArrayBuffer) {
		const plan = new Parcel(buffer)
		const names = plan.names()
		const starts = plan.doubles()
		function at(i: number) {
			return {
				x: atNum(starts, i),
				y: atNum(starts, Number.increment(i)),
				yaw: atNum(starts, i + 3),
				z: atNum(starts, i + 2)
			}
		}
		this.start = {foe: at(4), hero: at(0)}
		const walls = plan.doubles()
		const faces = plan.doubles()
		this.soil = new Heights(plan)
		this.road = new Road(plan)
		const rims = plan.doubles()
		this.eaves = Array.makeBy(rims.length / EAVE, i => {
			const n = i * EAVE
			return makeBox({
				a: atNum(rims, n + 4),
				eave: {drop: atNum(rims, n + 7), lip: atNum(rims, n + 6)},
				hx: atNum(rims, n + 5),
				hz: 0.8,
				name: 'eave',
				x: atNum(rims, n),
				y0: atNum(rims, Number.increment(n)),
				y1: atNum(rims, n + 3),
				z: atNum(rims, n + 2)
			})
		})
		this.encounters = [
			// Down on the quay, out of sight of the start.
			{at: {x: 48.8, y: 2.3, yaw: 2.13, z: 74.1}, radius: 7, sand: false},
			{at: at(8), radius: 9.5, sand: false},
			{at: at(12), radius: 14, sand: true}
		]
		forRange(0, walls.length / WALL, i => {
			const wall = new Wall(walls, i * WALL, names)
			this.cover(wall.x - wall.far, wall.x + wall.far, wall.z - wall.far, wall.z + wall.far, cell => {
				const list: Wall[] = cell.walls
				list[list.length] = wall
			})
		})
		// Even the outcrops beyond the track are reachable from the water.
		// Their upper faces belong to the ground, not to a roof one can walk under.
		this.facets(plan.floats(), cell => cell.rocks)
		this.facets(faces, cell => cell.faces)
		this.exits = plan.bytes()
	}
	private facets(faces: Float64Array | Float32Array, listOf: (cell: Cell) => Facet[]) {
		forRange(0, faces.length / FACE, i => {
			const face = new Facet(faces, i * FACE)
			this.cover(face.x0, face.x1, face.z0, face.z1, cell => {
				const list: Facet[] = listOf(cell)
				list[list.length] = face
			})
		})
	}
	private cover(x0: number, x1: number, z0: number, z1: number, add: (cell: Cell) => void) {
		forRange(Math.floor(x0 / SIDE), Number.increment(Math.floor(x1 / SIDE)), i => {
			forRange(Math.floor(z0 / SIDE), Number.increment(Math.floor(z1 / SIDE)), j => {
				const id = key(i, j)
				add(
					pipe(
						this.cells,
						MutableHashMap.get(id),
						Option.getOrElse(() => {
							const made = new Cell()
							MutableHashMap.set(this.cells, id, made)
							return made
						})
					)
				)
			})
		})
	}
	private cellAt(x: number, z: number) {
		const id = key(Math.floor(x / SIDE), Math.floor(z / SIDE))
		if (id !== this.lastKey) {
			this.lastCell = MutableHashMap.get(this.cells, id)
			this.lastKey = id
		}
		return Option.getOrUndefined(this.lastCell)
	}
	ground(x: number, z: number) {
		const soil = this.soil.ground(x, z)
		return this.cellAt(x, z)?.ground(x, z, soil) ?? soil
	}
	roof(x: number, z: number, y: number) {
		return this.road.roof(x, z, y)
	}
	floor(x: number, z: number, y: number) {
		const cell = this.cellAt(x, z)
		const top = y + STEP_HEIGHT
		const soil = this.soil.ground(x, z)
		const ground = this.road.floor(x, z, top, cell?.ground(x, z, soil) ?? soil)
		const h = larger(ground, cell?.height(x, z, top) ?? EMPTY)
		if (top > 1e8) return h < -1e5 ? -Infinity : h
		if (h > top || (cell?.height(x, z, Number.increment(top)) ?? EMPTY) > top + 0.05) return Infinity
		if (h < -1e5) return -Infinity
		return cell?.blocked(x, z, h) === true ? Infinity : h
	}
	// One bit per quarter metre, flooded backwards from the road over
	// walkable steps and one-way drops. Do not borrow the roof above a yard.
	returns(at: Vec) {
		const x = Math.floor(at.x * 4 + 0.5)
		const z = Math.floor(at.z * 4 + 0.5)
		if (x < 0 || x >= 2400 || z < 0 || z >= 2900) return false
		const cell = z * 2400 + x
		const byte = atNum(this.exits, Math.floor(cell / 8))
		return Math.floor(byte / 2 ** (cell % 8)) % 2 === 1 && Math.abs(this.floor(x / 4, z / 4, 1e9) - at.y) < 0.34
	}
	slick(x: number, z: number, y: number) {
		if (this.cellAt(x, z)?.slick(x, z, y) === true) return true
		if (Math.abs(this.ground(x, z) - y) > 0.06 || !this.road.line.outside(x, z)) return false
		return (
			exactHypot(this.ground(x + 0.4, z) - this.ground(x - 0.4, z), this.ground(x, z + 0.4) - this.ground(x, z - 0.4)) /
				0.8 >
			0.92
		)
	}
	street(x: number, z: number, y: number) {
		return this.road.line.street(x, z, y, this.ground(x, z))
	}
	near(x: number, z: number, r: number) {
		this.query = Number.increment(this.query)
		const found = this.road.near(x, z, r)
		nearbyCells(x, z, r, SIDE, (i, j) => {
			const cell = Option.getOrUndefined(MutableHashMap.get(this.cells, key(i, j)))
			if (Predicate.isUndefined(cell)) return
			for (const wall of cell.walls) wall.visit(this.query, x, z, r, found)
		})
		return found
	}
	holds(x: number, z: number, r: number) {
		const found = this.near(x, z, r)
		for (const edge of this.eaves) {
			if (exactHypot(edge.centre.x - x, edge.centre.z - z) < r + edge.far) found[found.length] = edge
		}
		return found
	}
}
