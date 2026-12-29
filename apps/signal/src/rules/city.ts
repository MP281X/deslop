// A city's collision plan. The street runs under stoops and terraces; the
// triangles that carry the feet do not themselves become movement walls.
import {Array, Function, MutableHashMap, Number, Option, Predicate, pipe} from 'effect'

import {exactCos, exactHypot, exactSin} from './exact.ts'
import {STEP_HEIGHT} from './land.ts'
import type {Land, LandStart, Ride, Encounter} from './land.ts'
import {clamp, f32, f64, forRange, isFiniteNumber, larger, nearbyCells, smaller, smooth} from './math.ts'
import {Parcel} from './parcel.ts'
import {RINGS, SWORD} from './rings.ts'
import {Road} from './road.ts'
import {makeBox, makePost} from './solid.ts'
import type {Solid} from './solid.ts'
import type {Vec} from './vector.ts'
import {WIND_UNIT, gustAt, rainAt} from './weather.ts'

const EMPTY = -1e6
const SIDE = 6
const WALL = 12
const FACE = 14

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
		this.ax = rows[at + 6] ?? 0
		this.az = rows[at + 7] ?? 0
		this.base = rows[at + 5] ?? 0
		this.deep = rows[at + 4] ?? 0
		this.opens = (rows[at + 2] ?? 0) > 0
		this.tile = (rows[Number.increment(at)] ?? 0) === 2
		this.slick = (rows[Number.increment(at)] ?? 0) > 0 && exactHypot(this.ax, this.az) > 0.67
		this.a = rows[at + 8] ?? 0
		this.b = rows[at + 9] ?? 0
		this.c = rows[at + 10] ?? 0
		this.d = rows[at + 11] ?? 0
		this.e = rows[at + 12] ?? 0
		this.f = rows[at + 13] ?? 0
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
		this.name = names[f64(rows, at)] ?? 'wall'
		this.edge = f64(rows, Number.increment(at)) !== 0
		this.x = f64(rows, at + 4)
		this.z = f64(rows, at + 5)
		this.y0 = f64(rows, at + 6)
		this.y1 = f64(rows, at + 7)
		this.radius = f64(rows, at + 8)
		this.hx = f64(rows, at + 9)
		this.hz = f64(rows, at + 10)
		this.a = f64(rows, at + 11)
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
		this.x0 = f64(bounds, 0)
		this.z0 = f64(bounds, 1)
		this.width = f64(bounds, 2)
		this.height = f64(bounds, 3)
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
		const right = f32(this.samples, Number.increment(k))
		const bottom = f32(this.samples, k + this.width)
		const base = f32(this.samples, a + b < 1 ? k : Number.increment(k + this.width))
		const h =
			a + b < 1
				? base + (right - base) * a + (bottom - base) * b
				: base + (bottom - base) * (1 - a) + (right - base) * (1 - b)
		return isFiniteNumber(h) ? h : EMPTY
	}
}
export class City implements Land {
	readonly start: LandStart
	readonly rings = RINGS
	private readonly cells = MutableHashMap.empty<number, Cell>()
	// Ground rays usually ask about the same six-metre cell many times in succession.
	private lastKey = Infinity
	private lastCell = Option.none<Cell>()
	private query = 0
	private readonly soil: Heights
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
	readonly rain = rainAt
	readonly rest = Option.none()

	readonly water = Function.constant(0)
	readonly wind = gustAt
	constructor(buffer: ArrayBuffer) {
		const plan = new Parcel(buffer)
		const names = plan.names()
		const starts = plan.doubles()
		function at(i: number) {
			return {x: f64(starts, i), y: f64(starts, Number.increment(i)), yaw: f64(starts, i + 3), z: f64(starts, i + 2)}
		}
		this.start = {foe: at(4), hero: at(0)}
		const walls = plan.doubles()
		const faces = plan.doubles()
		this.soil = new Heights(plan)
		this.road = new Road(plan)
		this.encounters = [
			// Down on the quay, out of sight of the start.
			{at: {x: 48.8, y: 2.3, yaw: 2.13, z: 74.1}, kind: 0, radius: 7, sand: false, stays: true},
			// The wide terrace over the strait.
			{at: {x: 90.3, y: 18.87, yaw: -2.07, z: 196.4}, kind: 2, radius: 9, sand: false, stays: true},
			{at: at(8), kind: 1, radius: 9.5, sand: false, stays: true},
			{at: {x: 343.5, y: 55.6, yaw: 0.28, z: 448.8}, kind: 3, radius: 9, sand: false, stays: true},
			{at: at(12), kind: 0, radius: 14, sand: true, stays: true},
			// The Doorman keeps the way to the ship.
			{at: {x: 487.3, y: 27, yaw: -2.44, z: 629}, kind: 4, radius: 13, sand: false, stays: false}
		]
		forRange(0, walls.length / WALL, i => {
			this.raise(new Wall(walls, i * WALL, names))
		})
		const [x, y, z] = SWORD
		this.raise(new Wall(new Float64Array([-1, 0, 0, 0, x, z, y, y + 1.6, 0.1, 0, 0, 0]), 0, names))
		// Even the outcrops beyond the track are reachable from the water.
		// Their upper faces belong to the ground, not to a roof one can walk under.
		this.facets(plan.floats(), cell => cell.rocks)
		this.facets(faces, cell => cell.faces)
	}
	private raise(wall: Wall) {
		this.cover(wall.x - wall.far, wall.x + wall.far, wall.z - wall.far, wall.z + wall.far, cell => {
			const list: Wall[] = cell.walls
			list[list.length] = wall
		})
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
	slick(x: number, z: number, y: number) {
		if (this.cellAt(x, z)?.slick(x, z, y) === true) return true
		if (Math.abs(this.ground(x, z) - y) > 0.06 || !this.road.line.outside(x, z)) return false
		return (
			exactHypot(this.ground(x + 0.4, z) - this.ground(x - 0.4, z), this.ground(x, z + 0.4) - this.ground(x, z - 0.4)) /
				0.8 >
			0.92
		)
	}
	surface(x: number, z: number, y: number) {
		if (
			Array.some(this.encounters, fight => fight.sand && exactHypot(x - fight.at.x, z - fight.at.z) < fight.radius + 6)
		) {
			return 'sand' as const
		}
		if (this.road.line.metres(x, z) <= 104.5) return 'stone' as const
		const soil = this.soil.ground(x, z)
		if (Math.abs(y - soil) > 0.15) return 'stone' as const
		const cell = this.cellAt(x, z)
		if (Predicate.isNotUndefined(cell) && cell.ground(x, z, soil) > soil + 0.08) return 'stone' as const
		return y <= 2.2 ? ('sand' as const) : ('earth' as const)
	}
	exposure(x: number, z: number, y: number) {
		const metres = this.road.line.metres(x, z)
		const strait = smooth(metres, 200, 235) * (1 - smooth(metres, 415, 455))
		const high = smooth(y, 14, 34)
		const open = larger(strait * 0.9, high * 0.85)
		if (open <= 0.01) return 0
		const upX = x - WIND_UNIT.x * 2.2
		const upZ = z - WIND_UNIT.z * 2.2
		const sheltered = Array.some(
			this.near(upX, upZ, 1.8),
			wall => wall.y1 > y + 1.4 && wall.y0 <= y + 1.6 && wall.beside(upX, upZ, 1.4)
		)
		return clamp(open * (sheltered ? 0.3 : 1))
	}
	// Enumerate once for the admin overlay, without materialising unseen solids.
	obstacles() {
		return pipe(
			this.cells,
			MutableHashMap.values,
			Array.fromIterable,
			Array.flatMap(cell => cell.walls),
			Array.dedupe
		)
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
}
