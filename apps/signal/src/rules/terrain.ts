// The floors half a metre apart that a body could stand on, and the ways between them. Only the land is kept here, never
// what a fighter made of it.
import {Array, MutableHashMap, MutableRef, Number, Option, Predicate, Tuple, pipe} from 'effect'

import {exactHypot} from './exact.ts'
import type {Handling} from './handling.ts'
import type {Land} from './land.ts'
import {f64, larger, smaller} from './math.ts'
import {Cut, Way} from './solid.ts'
import type {Solid} from './solid.ts'
import {Vec} from './vector.ts'

const DIRECTIONS = [
	[1, 0],
	[0, 1],
	[-1, 0],
	[0, -1],
	[1, 1],
	[-1, 1],
	[-1, -1],
	[1, -1]
] as const
// How many cells away he climbs or drops to.
const LEAPS = [1, 2, 3, 4] as const
export const CELL = 0.5
export const DROP = 4.5
// Where each failed corner begins in a list of sixteen.
export const PAIRS = Array.makeBy(16, i => i * 2)
const CUT = new Cut()
const A = new Vec()
const B = new Vec()

export function barred(bars: Float64Array, x: number, z: number, r: number) {
	for (const i of PAIRS) {
		if (Math.abs(f64(bars, i) - x) < r && Math.abs(f64(bars, Number.increment(i)) - z) < r) return true
	}
	return false
}

export function visible(land: Land, from: Vec, to: Vec) {
	const length = exactHypot(to.x - from.x, to.z - from.z)
	A.put(from.x, from.y + 1.6, from.z)
	B.put(to.x, to.y + 1.5, to.z)
	for (const wall of land.near((A.x + B.x) / 2, (A.z + B.z) / 2, length / 2 + 0.2)) {
		if (CUT.through(wall, A, B)) return false
	}
	const d = MutableRef.make(1)
	while (d.current < length) {
		const t = d.current / length
		d.current += 0.7
		if (land.floor(A.x + (B.x - A.x) * t, A.z + (B.z - A.z) * t, A.y + (B.y - A.y) * t) === Infinity) return false
	}
	return true
}

export class Floor {
	readonly at: Vec
	readonly i: number
	readonly j: number
	paths = Option.none<readonly Passage[]>()

	constructor(i: number, j: number, y: number) {
		this.at = new Vec(i * CELL, y, j * CELL)
		this.i = i
		this.j = j
	}

	connect(paths: readonly Passage[]) {
		this.paths = Option.some(paths)
	}
}

// On foot, 0, up, 1, or down, 2.
export type Passage = {readonly cost: number; readonly floor: Floor; readonly kind: number}

function leapOf(rise: number) {
	if (rise > 0.5 && rise <= 2.5) return 1
	return rise < -0.5 && rise >= -DROP ? 2 : 0
}

// The faces round one place. Two of them across from each other leave no room between them.
export class Faces {
	private count = 0
	private readonly sides = Array.makeBy(12, () => new Vec())

	clear() {
		this.count = 0
	}

	fits(way: Way) {
		if (!Array.every(this.sides, (side, nth) => nth >= this.count || side.x * way.x + side.z * way.z >= -0.7)) {
			return false
		}
		this.sides[this.count]?.put(way.x, 0, way.z)
		this.count += 1
		return true
	}
}

export class Terrain {
	private readonly at = new Vec()
	private readonly faces = new Faces()
	private readonly known = MutableHashMap.empty<string, readonly Floor[]>()
	private readonly land: Land
	private readonly surveyed: unknown
	private readonly step: number
	private readonly wade: number
	private readonly way = new Way()

	constructor(land: Land, ground: Handling['ground']) {
		this.land = land
		this.surveyed = Option.getOrUndefined(land.breakage)?.removed
		this.step = ground.step
		this.wade = ground.wade
	}

	get current() {
		return this.surveyed === Option.getOrUndefined(this.land.breakage)?.removed
	}

	serves(ground: Handling['ground']) {
		return (
			this.current &&
			this.step === ground.step &&
			this.wade === ground.wade &&
			MutableHashMap.size(this.known) <= 40_000
		)
	}

	private height(x: number, z: number, y: number) {
		const floor = this.land.floor(x, z, y + this.step - 0.35)
		return floor < this.land.water(x, z) - this.wade ? -Infinity : floor
	}

	// Room for a body to stand there.
	private clear(walls: readonly Solid[], at: Vec, margin: number) {
		const wide = larger(margin, 0.43)
		this.faces.clear()
		return Array.every(walls, wall => {
			if (at.y > wall.y1 - this.step - 0.01 || at.y + 1.75 < wall.y0 || !wall.beside(at.x, at.z, wide)) return true
			const way = wall.away(at.x, at.z, this.way)
			return way.d >= wide || (way.d >= margin && this.faces.fits(way))
		})
	}

	overhead(x: number, z: number, y: number) {
		return this.clear(this.land.near(x, z, 0.4), this.at.put(x, y, z), 0.3)
	}

	// Whether he can walk straight there, but for the last part of the way.
	straight(start: Vec, end: Vec, bars: Float64Array, ends: {readonly from: number; readonly to: number}) {
		const length = exactHypot(end.x - start.x, end.z - start.z)
		if (length < ends.from + ends.to) return Math.abs(end.y - start.y) < 1.05
		const walls = this.land.near((start.x + end.x) / 2, (start.z + end.z) / 2, length / 2 + 0.5)
		const dx = (end.x - start.x) / length
		const dz = (end.z - start.z) / length
		const y = MutableRef.make(start.y)
		const d = MutableRef.make(ends.from)
		for (;;) {
			const along = smaller(d.current, length - ends.to)
			const x = start.x + dx * along
			const z = start.z + dz * along
			const floor = this.height(x, z, y.current)
			if (Math.abs(floor - y.current) > this.step + 0.02 || barred(bars, x, z, 0.4)) return false
			if (!this.clear(walls, this.at.put(x, floor, z), 0.33)) return false
			y.current = floor
			if (d.current >= length - ends.to) return Math.abs(end.y - floor) < 1.05
			d.current += 0.35
		}
	}

	// Lowest first.
	floors(i: number, j: number) {
		const key = `${i}:${j}`
		const known = Option.getOrUndefined(MutableHashMap.get(this.known, key))
		if (Predicate.isNotUndefined(known)) return known
		const x = i * CELL
		const z = j * CELL
		const walls = this.land.near(x, z, 0.46)
		const floors = pipe(
			// Of one place over the other, the highest thirteen: a tower's storeys and its cellar.
			Array.unfold({nth: 0, top: 1e5}, from => {
				const y = this.land.floor(x, z, from.top)
				return from.nth === 13 || Math.abs(y) >= 9e4 || y < this.land.water(x, z) - this.wade
					? Option.none()
					: Option.some(Tuple.make(y, {nth: Number.increment(from.nth), top: y - 0.7}))
			}),
			Array.reverse,
			Array.filter(y => this.clear(walls, this.at.put(x, y, z), 0.36)),
			Array.map(y => new Floor(i, j, y))
		)
		MutableHashMap.set(this.known, key, floors)
		return floors
	}

	level(places: readonly Floor[], y: number) {
		return Array.findFirst(places, place => Math.abs(place.at.y - y) <= this.step)
	}

	// Free over every cell on the way, as high as the higher of the two.
	private crosses(start: Floor, end: Floor, cells: number) {
		const y = end.at.y > start.at.y ? end.at.y + 0.02 : start.at.y
		return Array.every(Array.range(0, cells), n =>
			this.overhead(
				(start.i + ((end.i - start.i) / cells) * n) * CELL,
				(start.j + ((end.j - start.j) / cells) * n) * CELL,
				y
			)
		)
	}

	// Straight on over an edge: the first place to climb to and the first to drop to, unless he could walk on before.
	private leaps(start: Floor, dx: number, dz: number) {
		const tried = {down: false, up: false}
		return Array.flatMap(LEAPS, n => {
			if (tried.up && tried.down) return []
			const places = this.floors(start.i + dx * n, start.j + dz * n)
			if (Option.isSome(this.level(places, start.at.y))) {
				tried.up = true
				tried.down = true
				return []
			}
			const best = Option.getOrUndefined(
				Array.findLast(places, place => {
					const kind = leapOf(place.at.y - start.at.y)
					return (kind === 1 && !tried.up) || (kind === 2 && !tried.down)
				})
			)
			if (Predicate.isUndefined(best)) return []
			const up = best.at.y > start.at.y
			if (up) tried.up = true
			else tried.down = true
			if (!this.crosses(start, best, n)) return []
			return [{cost: n * CELL + (up ? 3 + best.at.y - start.at.y : 1.5), floor: best, kind: up ? 1 : 2}]
		})
	}

	passages(start: Floor) {
		const known = Option.getOrUndefined(start.paths)
		if (Predicate.isNotUndefined(known)) return known
		const flat = Array.map(DIRECTIONS, way =>
			Option.getOrUndefined(this.level(this.floors(start.i + way[0], start.j + way[1]), start.at.y))
		)
		const paths = Array.flatMap(DIRECTIONS, (way, nth) => {
			const floor = flat[nth]
			if (nth < 4) {
				return Predicate.isUndefined(floor) ? this.leaps(start, way[0], way[1]) : [{cost: CELL, floor, kind: 0}]
			}
			// Across a corner only where both sides of it are free.
			const sides = [flat[nth - 4], flat[(nth - 3) % 4], floor]
			return Predicate.isUndefined(floor) || Array.some(sides, Predicate.isUndefined)
				? []
				: [{cost: CELL * Math.SQRT2, floor, kind: 0}]
		})
		start.connect(paths)
		return paths
	}
}

const CACHE = new WeakMap<Land, Terrain>()

// Begun again once it has grown too big. A search under way keeps the one it has.
export function terrain(land: Land, ground: Handling['ground']) {
	const known = CACHE.get(land)
	if (known?.serves(ground) === true) return known
	const fresh = new Terrain(land, ground)
	CACHE.set(land, fresh)
	return fresh
}
