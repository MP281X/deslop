import {Array, Number, Option, Schema} from 'effect'

import type {Extent} from './bounds.ts'
import {MATERIAL} from './materials.ts'
import {stageField} from './props.ts'

import type {Look} from '#rules/biome.ts'
import type {Country} from '#rules/country.ts'
import {PAINT} from '#rules/highlands.ts'
import {clamp, f32, forRange, larger, smaller, smooth} from '#rules/math.ts'
import {Way} from '#rules/solid.ts'
import type {Solid} from '#rules/solid.ts'
import {structureOf} from '#rules/structures.ts'
import {FIELD, PITCH, scatter} from '#rules/survey.ts'
import {distanceToRoad, trailAt} from '#rules/watershed.ts'

// Bare slate: neither grass nor bush roots where the grove reads below this.
const BARE = -1.2
// The words of one corner of a tile, in the order of `Plot` in the shader: where it is, its slope and what covers it, the
// heights of the coarser tile and its water, and how its neighbours lie.
const AT = {bed: 1, coarseBed: 8, coarseWater: 9, dx: 4, dz: 5, grove: 6, snow: 7, verge: 15, water: 10} as const
const PLOT = 16
const GRID = 26 * 26
export const CELLS = 25
export const MEADOW = 268
export const ROOT = 4
export const SIDE = CELLS * PITCH
export const VERTICES = GRID * PLOT * 4
export const BLADES = 12 * 12
export const TERRAIN_COUNT = CELLS * CELLS * 6
// Behind its corners a tile keeps the triangles of its water, the roots of its grass and its far trees.
export const ROOTS = VERTICES + 2 * TERRAIN_COUNT
export const CROWNS = ROOTS + 4 * CELLS * CELLS

export type PlotRequest = {readonly step: number; readonly x: number; readonly z: number}
export const STEMS = TERRAIN_COUNT + BLADES + 12 * 12 * 6
export function triangleOrder() {
	const crownStart = TERRAIN_COUNT + BLADES
	const indices = new Uint16Array(STEMS + 24)
	// Share ring vertices across the seam and the neighbouring tiers.
	forRange(0, 12 * 12, k => {
		const next = k % 12 === 11 ? k - 11 : Number.increment(k)
		indices.set([k, next, k + 12, next, next + 12, k + 12], crownStart + 6 * k)
	})

	forRange(0, BLADES, k => {
		const start = k - (k % 12)
		const corner = [0, 1, 2, 1, 4, 2, 2, 4, 8, 4, 10, 8][k % 12] ?? 0
		indices[TERRAIN_COUNT + k] = k < 12 ? k : start + corner
		// Beyond flower range the first fan, too, only needs six distinct vertices.
		if (k < 24) indices[STEMS + k] = start + corner
	})
	forRange(0, CELLS * CELLS, k => {
		const i = k + Math.floor(k / CELLS)
		indices.set([i, i + 26, i + 27, i, i + 27, Number.increment(i)], k * 6)
	})

	return indices
}

// Not on the duplicate east and south edges.
function inside(k: number) {
	return k % 26 < CELLS && k < GRID - 26
}

// On dry, gentle ground without snow, off the roads and decks.
function bears(values: Float32Array, at: number) {
	return (
		f32(values, at + AT.verge) > -0.46 &&
		f32(values, at + AT.bed) > f32(values, at + AT.water) + 0.48 &&
		f32(values, at + AT.snow) < 0.39 &&
		f32(values, at + AT.grove) >= BARE &&
		Math.hypot(f32(values, at + AT.dx), f32(values, at + AT.dz)) < 0.79
	)
}

// Cache sparse roots with the tile. The same lattice survives all
// three resolutions.
function rooted(k: number, i: number, j: number, values: Float32Array) {
	return i % ROOT === 0 && j % ROOT === 0 && inside(k) && bears(values, k * PLOT)
}

function crownAt(
	values: Float32Array,
	at: number,
	one: {readonly i: number; readonly j: number; readonly seed: number; readonly spire: boolean}
) {
	const size = scatter(one.j, one.i, 721)
	const height = (one.spire ? 5.3 : 2.7) * (0.68 + 0.86 * size)
	return [
		one.i * PITCH,
		f32(values, at + AT.bed),
		one.j * PITCH,
		one.spire ? MATERIAL.needle : MATERIAL.leaf,
		height * (one.spire ? 0.124 : 0.36),
		height,
		height * (one.spire ? 0.114 : 0.32),
		size,
		f32(values, at + AT.dx),
		f32(values, at + AT.dz),
		one.seed * 109,
		0
	]
}

// The land under one tile.
class Ground {
	private readonly country: Country
	private readonly cover: readonly Solid[]
	private readonly bridges: Parameters<typeof trailAt>[0]
	private readonly roads: Parameters<typeof trailAt>[0]
	private readonly step: number
	private readonly way = new Way()
	private paving = 0
	private readonly x: number
	private readonly z: number

	constructor(country: Country, x: number, z: number, step: number) {
		// A field spans two fine tiles. Keep grass out of the arch approach.
		const field =
			step <= 2 ? country.field(Math.floor((x * PITCH) / FIELD), Math.floor((z * PITCH) / FIELD)) : undefined
		this.country = country
		// Roadside floors and the quarry's convex feet aren't features.
		// Use their collision outlines, clipped to this tile.
		this.cover =
			step === 1
				? Array.filter(
						field?.walls ?? [],
						wall =>
							wall.beside(x * PITCH + SIDE / 2, z * PITCH + SIDE / 2, SIDE / 2 + PITCH) &&
							(wall.polygon || wall.name === 'slab' || structureOf(wall).tread === 'deck')
					)
				: []
		this.roads = field?.roads ?? []
		// The field at the midpoint owns the mesh, but the road is
		// known on both banks. Mask the landing beyond the field line.
		this.bridges = Array.filter(this.roads, leg => Option.isSome(leg.spans))
		this.step = step
		this.x = x
		this.z = z
	}

	// Shade stays with the ground. A buried cliff foot or a deck can
	// exclude a whole fan without painting a square of road beside it.
	private covered(u: number, v: number) {
		const x = u + PITCH * 0.5
		const z = v + PITCH * 0.5
		const reach = PITCH * Math.SQRT1_2
		if (Array.isReadonlyArrayNonEmpty(this.bridges) && distanceToRoad(this.bridges, x, z) < 2.4 + reach) return true
		return Array.some(this.cover, wall => wall.beside(x, z, reach) && wall.away(x, z, this.way).d <= reach)
	}

	verge(u: number, v: number, options: {readonly dry: boolean}) {
		this.paving = 0
		if (this.country.map.settled(u, v, 0.6)) return -1.3
		if (!options.dry || Array.isReadonlyArrayEmpty(this.roads)) return 0
		const trail = trailAt(this.roads, u, v)
		if (trail.spans || trail.d >= 3.2 * 3.2) return 0
		// In the dry strip use the sign of the unused fall word. A float
		// holds 16 bits of chainage and 8 across (1/128 and 1/32 m).
		this.paving = -(Math.floor(trail.along * 128) * 256 + clamp(Math.floor(trail.across * 32) + 128, 1, 255))
		return -2 * larger(0, 1 - Math.sqrt(trail.d) / 3.2)
	}

	// How it and its water fall here, by the four neighbours.
	lie(i: number, j: number) {
		const point = this.country.map.node(i, j)
		const west = this.country.map.node(i - this.step, j)
		const east = this.country.map.node(i + this.step, j)
		const north = this.country.map.node(i, j - this.step)
		const south = this.country.map.node(i, j + this.step)
		const span = 2 * this.step * PITCH
		// A concave break in the water profile marks the foot, not the crest.
		const plunge = larger(larger(west.water, east.water), larger(north.water, south.water)) - point.water
		const ahead = point.water - smaller(smaller(west.water, east.water), smaller(north.water, south.water))
		const impact =
			point.fall * smooth(plunge / (span * 0.5), 0.13, 1.12) * (1 - smooth(ahead / (span * 0.5), 0.05, 0.72))
		return {
			dx: (west.bed - east.bed) / span,
			dz: (north.bed - south.bed) / span,
			east: east.bed - point.bed,
			fall: point.fall * Math.hypot((west.water - east.water) / span, (north.water - south.water) / span),
			foams: this.step <= 2 && impact > 0.58 && point.water > point.bed + 0.08,
			impact,
			south: south.bed - point.bed
		}
	}

	// The same place on the lattice one tier coarser.
	private coarse(i: number, j: number) {
		if (this.step === ROOT) return this.country.map.node(i, j)
		const pair = this.step * 2
		const a = i - pair * Math.floor(i / pair)
		const b = j - pair * Math.floor(j / pair)
		const lo = this.country.map.node(i - a, j - b)
		const hi = this.country.map.node(i + a, j + b)
		return {bed: (lo.bed + hi.bed) * 0.5, water: (lo.water + hi.water) * 0.5}
	}

	// Writes every plot of the tile. Returns what grows and foams on it.
	rise(values: Float32Array) {
		const growth: Look['growth'] = PAINT.growth
		const state = {
			covered: new Uint8Array(GRID),
			crowns: Array.empty<readonly number[]>(),
			foam: Array.empty<readonly number[]>(),
			wet: false
		}
		forRange(0, GRID, k => {
			const i = this.x + (k % 26) * this.step
			const j = this.z + Math.floor(k / 26) * this.step
			const point = this.country.map.node(i, j)
			const coarse = this.coarse(i, j)
			if (point.bed <= point.water || coarse.bed <= coarse.water) state.wet = true
			const lie = this.lie(i, j)
			const u = i * PITCH
			const v = j * PITCH
			const verge = this.verge(u, v, {dry: point.bed > point.water})
			if (lie.foams && inside(k)) {
				state.foam[state.foam.length] = [u, point.water, v, scatter(i, j, this.country.map.seed)]
			}
			values.set(
				[
					u,
					point.bed,
					v,
					this.step * SIDE,
					lie.dx,
					lie.dz,
					point.grove,
					point.snow,
					coarse.bed,
					coarse.water,
					point.water,
					this.paving < 0 ? this.paving : lie.fall,
					lie.east,
					lie.south,
					this.country.map.node(i + this.step, j + this.step).bed - point.bed,
					verge < 0 ? verge : lie.impact
				],
				k * PLOT
			)
			if (this.covered(u, v)) {
				state.covered[k] = 1
				return
			}
			const seed = scatter(i, j, this.country.map.seed)
			if (seed < growth.crown && rooted(k, i, j, values)) {
				state.crowns[state.crowns.length] = crownAt(values, k * PLOT, {i, j, seed, spire: seed < growth.spire})
			}
		})
		return state
	}
}

// Metres from which the blades of a root can be seen, by how sparse a lattice it still lies on.
export const REACHES = [MEADOW, 114, 54] as const
function reachOf(tile: PlotRequest, k: number) {
	const a = tile.x + (k % 26) * tile.step
	const b = tile.z + Math.floor(k / 26) * tile.step
	if (a % 4 === 0 && b % 4 === 0) return MEADOW
	return a % 2 === 0 && b % 2 === 0 ? 114 : 54
}

// A triangle stays dry only when every corner stays dry at both resolutions.
export function bake(country: Country, indices: Uint16Array, request: PlotRequest, bounds: readonly Extent[]) {
	if (request.step === 0) return {props: stageField(country, request.x, request.z, bounds)}
	const values = new Float32Array(GRID * PLOT)
	const surface = new Ground(country, request.x, request.z, request.step).rise(values)
	const crowns = Array.flatten(surface.crowns)
	const bytes = new ArrayBuffer(CROWNS + 4 * crowns.length)
	new Float32Array(bytes, 0, values.length).set(values)
	const water = new Uint16Array(bytes, VERTICES)
	function wet(k: number) {
		const at = (indices[k] ?? 0) * PLOT
		return (
			f32(values, at + AT.water) >= f32(values, at + AT.bed) ||
			f32(values, at + AT.coarseWater) >= f32(values, at + AT.coarseBed)
		)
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

	// Those seen from farthest come first, so that a far tile draws only the first of them.
	const roots = Array.map(REACHES, reach =>
		Array.filter(Array.range(0, GRID - 27), k => {
			const i = k * PLOT
			return (
				inside(k) &&
				surface.covered[k] === 0 &&
				f32(values, i + AT.verge) >= Math.fround(-0.46) &&
				f32(values, i + AT.snow) < Math.fround(0.42) &&
				f32(values, i + AT.grove) >= BARE &&
				reachOf(request, k) === reach
			)
		})
	)
	new Uint32Array(bytes, ROOTS, CELLS * CELLS).set(Array.flatten(roots))
	new Float32Array(bytes, CROWNS).set(crowns)
	return {
		bytes,
		crowns: surface.crowns.length,
		foam: Array.flatten(surface.foam),
		roots: Array.map(roots, some => some.length),
		waterCount: state.count
	}
}

export type Baked = typeof Baked.Type
export const Baked = Schema.Union([
	Schema.Struct({
		bytes: Schema.instanceOf(ArrayBuffer),
		crowns: Schema.Int,
		foam: Schema.Array(Schema.Finite),
		roots: Schema.Array(Schema.Int),
		waterCount: Schema.Int
	}),
	Schema.Struct({
		props: Schema.Struct({
			packets: Schema.Array(
				Schema.Struct({
					index: Schema.Int,
					limit: Schema.Finite,
					site: Schema.Boolean,
					words: Schema.instanceOf(Float32Array)
				})
			)
		})
	})
])
