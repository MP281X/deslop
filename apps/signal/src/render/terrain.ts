import {Array, Number, Option, Predicate} from 'effect'

import type {Extent} from './bounds.ts'
import {stageField} from './props.ts'

import {besideArena} from '#rules/arenas.ts'
import type {Country} from '#rules/country.ts'
import {f32, forRange, larger, smaller, smooth} from '#rules/math.ts'
import {Way} from '#rules/solid.ts'
import {structureOf} from '#rules/structures.ts'
import {distanceToRoad, FIELD, PITCH, scatter} from '#rules/watershed.ts'

const PLOT = 16
const GRID = 26 * 26
export const CELLS = 25
export const MEADOW = 268
export const ROOT = 4
export const SIDE = CELLS * PITCH
export const VERTICES = GRID * PLOT * 4
export const TERRAIN_COUNT = CELLS * CELLS * 6
export const TILE_BYTES = VERTICES + 2 * TERRAIN_COUNT

export type PlotRequest = {readonly key: number; readonly step: number; readonly x: number; readonly z: number}
export function triangleOrder() {
	const crownStart = TERRAIN_COUNT + 72
	const crownCount = 12 * 12 * 6
	const indices = new Uint16Array(crownStart + crownCount)
	// Share ring vertices across the seam and the neighbouring tiers.
	forRange(0, 12 * 12, k => {
		const next = k % 12 === 11 ? k - 11 : Number.increment(k)
		indices.set([k, next, k + 12, next, next + 12, k + 12], crownStart + 6 * k)
	})

	forRange(0, 72, k => {
		const start = k - (k % 12)
		const corner = [0, 1, 2, 1, 4, 2, 2, 4, 8, 4, 10, 8][k % 12] ?? 0
		indices[TERRAIN_COUNT + k] = k < 12 ? k : start + corner
	})
	forRange(0, CELLS * CELLS, k => {
		const i = k + Math.floor(k / CELLS)
		indices.set([i, i + 26, i + 27, i, i + 27, Number.increment(i)], k * 6)
	})

	return indices
}
// Cache sparse roots with the tile. The same lattice survives all
// three resolutions; exclude the duplicate east and south edges.
function crownAt(values: Float32Array, k: number, i: number, j: number, world: number) {
	if (i % ROOT !== 0 || j % ROOT !== 0 || k % 26 === CELLS || k >= GRID - 26) return Option.none<readonly number[]>()
	const seed = scatter(i, j, world)
	if (seed >= 0.052) return Option.none<readonly number[]>()
	const at = k * PLOT
	const dx = f32(values, at + 4)
	const dz = f32(values, at + 5)
	const bed = f32(values, Number.increment(at))
	if (
		f32(values, at + 15) <= -0.46 ||
		bed <= f32(values, at + 10) + 0.48 ||
		f32(values, at + 7) >= 0.39 ||
		Math.hypot(dx, dz) >= 0.79
	) {
		return Option.none<readonly number[]>()
	}
	const size = scatter(j, i, 721)
	const spire = seed < 0.009
	const height = (spire ? 5.3 : 2.7) * (0.68 + 0.86 * size)
	return Option.some([
		i * PITCH,
		bed,
		j * PITCH,
		spire ? 8 : 9,
		height * (spire ? 0.124 : 0.36),
		height,
		height * (spire ? 0.114 : 0.32),
		size,
		dx,
		dz,
		seed * 109,
		0
	])
}

function elevation(country: Country, values: Float32Array, x: number, z: number, step: number) {
	const way = new Way()
	const state = {crowns: Array.empty<number>(), foam: Array.empty<number>(), wet: false}
	// A field spans two fine tiles. Keep grass out of the arch approach.
	const field = step <= 2 ? country.field(Math.floor((x * PITCH) / FIELD), Math.floor((z * PITCH) / FIELD)) : undefined
	// The sparse, non-colliding crowns must respect the same sight lines as the solid trees.
	const beside = besideArena(country.map, {
		i: Math.floor(((x + (step * CELLS) / 2) * PITCH) / FIELD),
		j: Math.floor(((z + (step * CELLS) / 2) * PITCH) / FIELD)
	})
	const decks = step === 1 ? Array.filter(field?.features ?? [], f => structureOf(f.solid).tread === 'deck') : []
	forRange(0, GRID, k => {
		const i = x + (k % 26) * step
		const j = z + Math.floor(k / 26) * step
		const a = step === ROOT ? 0 : i - step * 2 * Math.floor(i / (step * 2))
		const b = step === ROOT ? 0 : j - step * 2 * Math.floor(j / (step * 2))
		const point = country.map.node(i, j)
		const lo = country.map.node(i - a, j - b)
		const hi = country.map.node(i + a, j + b)
		const h = (lo.bed + hi.bed) * 0.5
		const w = (lo.water + hi.water) * 0.5
		if (point.bed <= point.water || h <= w) state.wet = true
		const west = country.map.node(i - step, j)
		const east = country.map.node(i + step, j)
		const north = country.map.node(i, j - step)
		const south = country.map.node(i, j + step)
		const span = 2 * step * PITCH
		const dx = (west.bed - east.bed) / span
		const dz = (north.bed - south.bed) / span
		const wx = (west.water - east.water) / span
		const wz = (north.water - south.water) / span
		// A concave break in the water profile marks the foot, not the crest.
		const plunge = larger(larger(west.water, east.water), larger(north.water, south.water)) - point.water
		const ahead = point.water - smaller(smaller(west.water, east.water), smaller(north.water, south.water))
		const impact =
			point.fall * smooth(plunge / (span * 0.5), 0.13, 1.12) * (1 - smooth(ahead / (span * 0.5), 0.05, 0.72))
		const u = i * PITCH
		const v = j * PITCH
		if (impact > 0.58 && point.water > point.bed + 0.08 && step <= 2 && k % 26 < CELLS && k < GRID - 26) {
			const at = state.foam.length
			state.foam[at] = u
			state.foam[Number.increment(at)] = point.water
			state.foam[at + 2] = v
			state.foam[at + 3] = scatter(i, j, country.map.seed)
		}
		const trail = Predicate.isUndefined(field) ? 0 : larger(0, 1 - distanceToRoad(field.roads, u, v) / 2.8)
		const verge = trail > 0 && point.bed > point.water ? -trail * 2 : impact
		const covered = Array.some(decks, f => {
			const cx = u + PITCH * 0.5
			const cz = v + PITCH * 0.5
			return f.solid.beside(cx, cz, 0.43) && f.solid.away(cx, cz, way).d < 0.43
		})
		values.set(
			[
				u,
				point.bed,
				v,
				step * SIDE,
				dx,
				dz,
				point.grove,
				point.snow,
				h,
				w,
				point.water,
				point.fall * Math.hypot(wx, wz),
				east.bed - point.bed,
				south.bed - point.bed,
				country.map.node(i + step, j + step).bed - point.bed,
				covered ? -1 : verge
			],
			k * PLOT
		)
		Option.map(crownAt(values, k, i, j, country.map.seed), crown => {
			if (Option.exists(beside, open => !open(u, v, 2.1))) return
			for (const word of crown) state.crowns[state.crowns.length] = word
		})
	})
	return state
}

// A triangle stays dry only when every corner stays dry at both resolutions.
export function bake(country: Country, indices: Uint16Array, request: PlotRequest, bounds: readonly Extent[]) {
	if (request.step === 0) return {key: request.key, props: stageField(country, request.x, request.z, bounds)}
	const bytes = new ArrayBuffer(TILE_BYTES)
	const values = new Float32Array(bytes, 0, GRID * PLOT)
	const surface = elevation(country, values, request.x, request.z, request.step)
	const water = new Uint16Array(bytes, VERTICES)
	function wet(k: number) {
		const at = (indices[k] ?? 0) * PLOT
		return f32(values, at + 10) >= f32(values, Number.increment(at)) || f32(values, at + 9) >= f32(values, at + 8)
	}
	const state = {count: 0}
	if (surface.wet) {
		forRange(0, TERRAIN_COUNT / 3, triangle => {
			const i = triangle * 3
			if (!wet(i) && !wet(Number.increment(i)) && !wet(i + 2)) return
			water[state.count] = indices[i] ?? 0
			water[Number.increment(state.count)] = indices[Number.increment(i)] ?? 0
			water[state.count + 2] = indices[i + 2] ?? 0
			state.count += 3
		})
	}

	// Compact only invariant exclusions here. Distance and clip tests run at the current eye.
	const roots = new Float32Array(CELLS * CELLS * 5)
	const grass = {n: 0}
	forRange(0, GRID - 26, k => {
		const i = k * PLOT
		if (k % 26 === 25 || f32(values, i + 15) < Math.fround(-0.46) || f32(values, i + 7) >= Math.fround(0.42)) return
		const a = request.x + (k % 26) * request.step
		const b = request.z + Math.floor(k / 26) * request.step
		const mid = a % 2 === 0 && b % 2 === 0 ? 114 : 54
		const reach = a % 4 === 0 && b % 4 === 0 ? MEADOW : mid
		const j: number = grass.n
		roots[j] = f32(values, i)
		roots[Number.increment(j)] = f32(values, Number.increment(i))
		roots[j + 2] = f32(values, i + 2)
		roots[j + 3] = k
		roots[j + 4] = reach
		grass.n += 5
	})
	return {
		bytes,
		crowns: Float32Array.from(surface.crowns),
		foam: surface.foam,
		key: request.key,
		roots: roots.subarray(0, grass.n),
		waterCount: state.count
	}
}

export type Baked = ReturnType<typeof bake>
