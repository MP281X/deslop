// Half metre samples, lowest floor first. Cache only the terrain, never a fighter's decisions.
import {Array, MutableRef, MutableHashMap, Number, Option, Predicate} from 'effect'

import {exactHypot} from './exact.ts'
import type {Land} from './land.ts'
import {f64, larger, smaller} from './math.ts'
import {Cut, Way} from './solid.ts'
import type {Solid} from './solid.ts'
import {Vec} from './vector.ts'

const STEP = 0.45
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
export const CELL = 0.5
export const DROP = 4.5
const PAIRS = Array.makeBy(16, i => i * 2)
const STEPS = Array.range(0, 7)
// A tower's storeys under its roof, a cellar's worth to spare. Most ground has one and the search ends there.
const STACK = Array.range(0, 12)
const SIDES = Array.makeBy(12, () => new Vec())
const OUT = new Way()
const CUT = new Cut()
const A = new Vec()
const B = new Vec()

export function barred(bars: Float64Array, x: number, z: number, r: number) {
	for (const i of PAIRS) {
		if (Math.abs(f64(bars, i) - x) < r && Math.abs(f64(bars, Number.increment(i)) - z) < r) return true
	}
	return false
}

function clear(walls: readonly Solid[], x: number, z: number, y: number, margin: number) {
	const wide = larger(margin, 0.43)
	const count = MutableRef.make(0)
	return Array.every(walls, wall => {
		if (
			y > wall.y1 - STEP - 0.01 ||
			y + 1.75 < wall.y0 ||
			x < wall.x0 - wide ||
			x > wall.x1 + wide ||
			z < wall.z0 - wide ||
			z > wall.z1 + wide
		) {
			return true
		}
		wall.away(x, z, OUT)
		if (OUT.d < margin) return false
		if (OUT.d >= wide) return true
		for (const side of SIDES) {
			if (side === SIDES[count.current]) break
			if (side.x * OUT.x + side.z * OUT.z < -0.7) return false
		}
		if (count.current < 12) {
			SIDES[count.current]?.put(OUT.x, 0, OUT.z)
			MutableRef.increment(count)
		}
		return true
	})
}

function height(land: Land, x: number, z: number, y: number) {
	const h = land.floor(x, z, y + STEP - 0.35)
	return h < land.water(x, z) - 0.85 ? -Infinity : h
}

function steep(land: Land, x: number, z: number, y: number) {
	if (!land.slick(x, z, y)) return false
	function sample(dx: number, dz: number) {
		const v = height(land, x + dx, z + dz, y + 0.3)
		return Math.abs(v) < 1e6 ? v : y
	}
	return exactHypot(sample(0.16, 0) - sample(-0.16, 0), sample(0, 0.16) - sample(0, -0.16)) > 0.32 * 0.67
}

export function straight(land: Land, start: Vec, end: Vec, bars: Float64Array, from = 0.4, to = 0.9) {
	const length = exactHypot(end.x - start.x, end.z - start.z)
	const y = MutableRef.make(start.y)
	if (length < from + to) return Math.abs(end.y - y.current) < 1.05
	const walls = land.near((start.x + end.x) / 2, (start.z + end.z) / 2, length / 2 + 0.5)
	const dx = (end.x - start.x) / length
	const dz = (end.z - start.z) / length
	const d = MutableRef.make(from)
	for (;;) {
		const along = smaller(d.current, length - to)
		const x = start.x + dx * along
		const z = start.z + dz * along
		const floor = height(land, x, z, y.current)
		if (Math.abs(floor - y.current) > STEP + 0.02 || !clear(walls, x, z, floor, 0.33) || barred(bars, x, z, 0.4)) {
			return false
		}
		y.current = floor
		if (d.current >= length - to) return Math.abs(end.y - y.current) < 1.05
		d.current += 0.35
	}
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

export function overhead(land: Land, x: number, z: number, y: number) {
	return clear(land.near(x, z, 0.4), x, z, y, 0.3)
}

export class Floor {
	readonly at: Vec
	readonly i: number
	readonly j: number
	paths = Option.none<readonly Passage[]>()
	connect(paths: readonly Passage[]) {
		this.paths = Option.some(paths)
	}
	constructor(i: number, j: number, y: number) {
		this.at = new Vec(i * CELL, y, j * CELL)
		this.i = i
		this.j = j
	}
}

export type Passage = {readonly cost: number; readonly floor: Floor; readonly kind: number}
const CACHE = new WeakMap<Land, MutableHashMap.MutableHashMap<string, readonly Floor[]>>()

// Do not evict floors in the middle of a search: its queue uses their identity.
export function terrain(land: Land) {
	const map = CACHE.get(land)
	if (Predicate.isNotUndefined(map) && MutableHashMap.size(map) <= 40_000) return {land, map}
	const fresh = MutableHashMap.empty<string, readonly Floor[]>()
	CACHE.set(land, fresh)
	return {land, map: fresh}
}

export type Terrain = ReturnType<typeof terrain>

export function floors(grid: Terrain, i: number, j: number) {
	const land: Land = grid.land
	const key = `${i}:${j}`
	const known = Option.getOrUndefined(MutableHashMap.get(grid.map, key))
	if (Predicate.isNotUndefined(known)) return known

	const x = i * CELL
	const z = j * CELL
	const walls = land.near(x, z, 0.46)
	const top = MutableRef.make(1e5)
	const sorted = Array.reverse(
		Array.flatMap(STACK, () => {
			if (top.current === -Infinity) return []
			const y = land.floor(x, z, top.current)
			if (Math.abs(y) >= 9e4 || y < land.water(x, z) - 0.85) {
				top.current = -Infinity
				return []
			}
			top.current = y - 0.7
			return clear(walls, x, z, y, 0.36) && !steep(land, x, z, y) ? [new Floor(i, j, y)] : []
		})
	)
	MutableHashMap.set(grid.map, key, sorted)
	return sorted
}

export function level(places: readonly Floor[], y: number) {
	return Array.findFirst(places, place => Math.abs(place.at.y - y) <= STEP)
}

function crosses(land: Land, start: Floor, dx: number, dz: number, steps: number, y: number) {
	for (const n of STEPS) {
		if (n > steps) break
		if (!overhead(land, (start.i + dx * n) * CELL, (start.j + dz * n) * CELL, y)) return false
	}
	return true
}

export function passages(grid: Terrain, start: Floor): readonly Passage[] {
	const cached = Option.getOrUndefined(start.paths)
	if (Predicate.isNotUndefined(cached)) return cached
	const flat = Array.map(DIRECTIONS, pair => level(floors(grid, start.i + pair[0], start.j + pair[1]), start.at.y))
	const paths = Array.flatMap(DIRECTIONS, (pair, index) => {
		if (
			index >= 4 &&
			(Option.isNone(flat[index - 4] ?? Option.none()) || Option.isNone(flat[(index - 3) % 4] ?? Option.none()))
		) {
			return []
		}
		const next = Option.getOrUndefined(flat[index] ?? Option.none())
		if (Predicate.isNotUndefined(next)) return [{cost: index < 4 ? CELL : CELL * Math.SQRT2, floor: next, kind: 0}]
		if (index >= 4) return []
		const dx = pair[0]
		const dz = pair[1]
		const tried = {down: false, up: false}
		return Array.flatMap([1, 2, 3, 4], n => {
			if (tried.up && tried.down) return []
			const levels = floors(grid, start.i + dx * n, start.j + dz * n)
			if (Option.isSome(level(levels, start.at.y))) {
				tried.up = true
				tried.down = true
				return []
			}
			const best = Option.getOrUndefined(
				Array.findLast(levels, place => {
					const rise = place.at.y - start.at.y
					return (rise > 0.5 && rise <= 2.5 && !tried.up) || (rise < -0.5 && rise >= -DROP && !tried.down)
				})
			)
			if (Predicate.isUndefined(best)) return []
			const higher = best.at.y > start.at.y
			if (higher) tried.up = true
			else tried.down = true
			if (!crosses(grid.land, start, dx, dz, n, higher ? best.at.y + 0.02 : start.at.y)) return []
			return [{cost: n * CELL + (higher ? 3 + best.at.y - start.at.y : 1.5), floor: best, kind: higher ? 1 : 2}]
		})
	})
	start.connect(paths)
	return paths
}
