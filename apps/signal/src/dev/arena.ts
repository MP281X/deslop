// Dedicated isolated Dev map: open central sparring court with 5 m distance markings,
// solid-sided stairs, enclosed ramp, 4-ring grapple chain, archway with real roof collision,
// shallow water + slick slope bay, and glowing night braziers/lamps.
// Every visual solid is built from the exact same specification as its collision solid.
import {Array, Function, Number, Option, Struct, Tuple} from 'effect'

import type {Scenery} from '#hands/city-view.ts'
import {indexFaces} from '#render/faces.ts'
import {stagedRain} from '#render/hour.ts'
import {gustOf} from '#render/storm.ts'
import type {DrawCall, StretchRenderBody, TerrainLayer} from '#render/streams.ts'
import {exactHypot} from '#rules/exact.ts'
import {STEP_HEIGHT, ironRing} from '#rules/land.ts'
import type {IronRing, Land, SpawnPoint} from '#rules/land.ts'
import {clamp, forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {makeBox} from '#rules/solid.ts'
import type {Solid} from '#rules/solid.ts'
import {bounds, planes} from '#stretch/bounds.ts'

// Placed far from Lisbon so neither Lisbon trees nor sea planes appear inside the Dev map.
const HALF = 26
const WALL_HIGH = 3
const STEP_COUNT = 12
const STEP_RISE = 0.17
const STEP_RUN = 0.36
const STAIRS_START_Z = 9
const TERRACE_END_Z = 21
const STAIRS_HALF_X = 3.2
const RAMP_X0 = 4
const RAMP_X1 = 8.2
const ARCH_CEILING = 2.6
const ARCH_TOP = 3.2
const WATER_X0 = -22
const WATER_X1 = -12
const WATER_Z0 = -22
const WATER_Z1 = -12
const WATER_FLOOR = -0.3
const WATER_LEVEL = -0.05
const SLICK_X0 = -12
const SLICK_X1 = -6
const SLICK_Z0 = -20
const SLICK_Z1 = -12
const SLICK_TOP = 1.75
const WALL_DYE: Vec3 = [0.46, 0.43, 0.41]
const STAIRS_END_Z = STAIRS_START_Z + STEP_COUNT * STEP_RUN
const TERRACE_TOP = STEP_COUNT * STEP_RISE
const BRAZIER_COORDS: readonly (readonly [number, number, number])[] = [
	[-10.5, 0, -8.5],
	[10.5, 0, -8.5],
	[-10.5, 0, 8.5],
	[10.5, 0, 8.5],
	[-6.5, TERRACE_TOP, 19.5],
	[6.5, TERRACE_TOP, 19.5],
	[11.2, 0, 3],
	[-11.2, 0, -10.2]
]

export const ARENA_ORIGIN: Vec3 = [-2000, 0, -2000]

export type ArenaPlace = {readonly name: string; readonly spot: SpawnPoint}

export const ARENA_PLACES: readonly ArenaPlace[] = [
	{name: 'COURT', spot: {x: ARENA_ORIGIN[0], y: 0, yaw: 0, z: ARENA_ORIGIN[2]}},
	{name: 'STAIRS', spot: {x: ARENA_ORIGIN[0] + 1.5, y: 0, yaw: 0, z: ARENA_ORIGIN[2] + 5.5}},
	{name: 'TERRACE', spot: {x: ARENA_ORIGIN[0], y: TERRACE_TOP, yaw: Math.PI, z: ARENA_ORIGIN[2] + 16.5}},
	{name: 'ARCHWAY', spot: {x: ARENA_ORIGIN[0] + 8.5, y: 0, yaw: -Math.PI / 2, z: ARENA_ORIGIN[2] + 3}},
	{name: 'WATER', spot: {x: ARENA_ORIGIN[0] - 17, y: WATER_FLOOR, yaw: Math.PI / 4, z: ARENA_ORIGIN[2] - 17}}
]

export type BoxSpec = {
	readonly a: number
	readonly dye: Vec3
	readonly hx: number
	readonly hz: number
	readonly mat: number
	readonly stand: boolean
	readonly x: number
	readonly y0: number
	readonly y1: number
	readonly z: number
}

const ALL_BOX_SPECS: readonly BoxSpec[] = [
	// North terrace deck
	{
		a: 0,
		dye: [0.64, 0.59, 0.52],
		hx: 8.6,
		hz: (TERRACE_END_Z - STAIRS_END_Z) / 2,
		mat: 3,
		stand: true,
		x: 0,
		y0: 0,
		y1: TERRACE_TOP,
		z: (STAIRS_END_Z + TERRACE_END_Z) / 2
	},
	// Solid cheek walls flanking stairs and enclosed ramp
	{
		a: 0,
		dye: [0.54, 0.5, 0.46],
		hx: 0.25,
		hz: (STAIRS_END_Z - STAIRS_START_Z) / 2,
		mat: 3,
		stand: false,
		x: -STAIRS_HALF_X - 0.25,
		y0: 0,
		y1: TERRACE_TOP,
		z: (STAIRS_START_Z + STAIRS_END_Z) / 2
	},
	{
		a: 0,
		dye: [0.54, 0.5, 0.46],
		hx: 0.4,
		hz: (STAIRS_END_Z - STAIRS_START_Z) / 2,
		mat: 3,
		stand: false,
		x: (STAIRS_HALF_X + RAMP_X0) / 2,
		y0: 0,
		y1: TERRACE_TOP,
		z: (STAIRS_START_Z + STAIRS_END_Z) / 2
	},
	{
		a: 0,
		dye: [0.54, 0.5, 0.46],
		hx: 0.25,
		hz: (STAIRS_END_Z - STAIRS_START_Z) / 2,
		mat: 3,
		stand: false,
		x: RAMP_X1 + 0.25,
		y0: 0,
		y1: TERRACE_TOP,
		z: (STAIRS_START_Z + STAIRS_END_Z) / 2
	},
	// Archway bay: south pier, north pier, and overhead roof deck
	{a: 0, dye: [0.56, 0.52, 0.48], hx: 2.5, hz: 0.75, mat: 3, stand: false, x: 14, y0: 0, y1: ARCH_CEILING, z: -0.25},
	{a: 0, dye: [0.56, 0.52, 0.48], hx: 2.5, hz: 0.75, mat: 3, stand: false, x: 14, y0: 0, y1: ARCH_CEILING, z: 6.25},
	{a: 0, dye: [0.62, 0.57, 0.5], hx: 2.5, hz: 4, mat: 4, stand: true, x: 14, y0: ARCH_CEILING, y1: ARCH_TOP, z: 3},
	// Grapple chain towers (west and south-east flanks — outside central sparring court)
	{a: 0, dye: [0.62, 0.55, 0.47], hx: 2, hz: 2, mat: 4, stand: true, x: -14, y0: 0, y1: 2.4, z: 12},
	{a: 0, dye: [0.6, 0.54, 0.46], hx: 2, hz: 2, mat: 4, stand: true, x: 14, y0: 0, y1: 2.2, z: -12},
	// Slick slope top landing platform
	{a: 0, dye: [0.52, 0.5, 0.48], hx: 1.5, hz: 4, mat: 7, stand: true, x: -4.5, y0: 0, y1: SLICK_TOP, z: -16},
	// Low step-up & medium cover blocks on east flank
	{a: 0, dye: [0.68, 0.58, 0.48], hx: 1.6, hz: 1.2, mat: 4, stand: true, x: 13, y0: 0, y1: 0.48, z: -5.5},
	{a: 0.3, dye: [0.58, 0.54, 0.5], hx: 1.5, hz: 1, mat: 3, stand: true, x: 18.5, y0: 0, y1: 1.15, z: -7},
	// Perimeter walls (exact visual/collision height match)
	{a: 0, dye: WALL_DYE, hx: HALF + 0.5, hz: 0.5, mat: 3, stand: false, x: 0, y0: -0.5, y1: WALL_HIGH, z: -HALF - 0.5},
	{a: 0, dye: WALL_DYE, hx: HALF + 0.5, hz: 0.5, mat: 3, stand: false, x: 0, y0: -0.5, y1: WALL_HIGH, z: HALF + 0.5},
	{a: 0, dye: WALL_DYE, hx: 0.5, hz: HALF + 0.5, mat: 3, stand: false, x: -HALF - 0.5, y0: -0.5, y1: WALL_HIGH, z: 0},
	{a: 0, dye: WALL_DYE, hx: 0.5, hz: HALF + 0.5, mat: 3, stand: false, x: HALF + 0.5, y0: -0.5, y1: WALL_HIGH, z: 0},
	// Brazier pedestals
	...Array.map(BRAZIER_COORDS, coord => ({
		a: 0,
		dye: [0.42, 0.39, 0.37] satisfies Vec3,
		hx: 0.38,
		hz: 0.38,
		mat: 3,
		stand: false,
		x: coord[0],
		y0: coord[1],
		y1: coord[1] + 1.35,
		z: coord[2]
	}))
]

export type DevArena = Land &
	Scenery & {
		readonly boxes: readonly BoxSpec[]
		readonly braziers: readonly (readonly [number, number, number])[]
		readonly solids: readonly Solid[]
	}

function inWaterBasin(x: number, z: number) {
	return (
		Number.between(x, {maximum: WATER_X1, minimum: WATER_X0}) &&
		Number.between(z, {maximum: WATER_Z1, minimum: WATER_Z0})
	)
}

function inSlickSlope(x: number, z: number) {
	return (
		Number.between(x, {maximum: SLICK_X1, minimum: SLICK_X0}) &&
		Number.between(z, {maximum: SLICK_Z1, minimum: SLICK_Z0})
	)
}

function arenaGroundHeight(worldX: number, worldZ: number) {
	const x = worldX - ARENA_ORIGIN[0]
	const z = worldZ - ARENA_ORIGIN[2]
	if (Math.abs(x) <= STAIRS_HALF_X && z >= STAIRS_START_Z && z < STAIRS_END_Z) {
		return Number.min(TERRACE_TOP, Number.increment(Math.floor((z - STAIRS_START_Z) / STEP_RUN)) * STEP_RISE)
	}
	if (
		Number.between(x, {maximum: RAMP_X1, minimum: RAMP_X0}) &&
		Number.between(z, {maximum: STAIRS_END_Z, minimum: STAIRS_START_Z})
	) {
		return TERRACE_TOP * clamp((z - STAIRS_START_Z) / (STAIRS_END_Z - STAIRS_START_Z))
	}
	if (inSlickSlope(x, z)) {
		return WATER_FLOOR + (SLICK_TOP - WATER_FLOOR) * clamp((x - SLICK_X0) / (SLICK_X1 - SLICK_X0))
	}
	if (inWaterBasin(x, z)) return WATER_FLOOR
	return 0
}

export function createDevArena(): DevArena {
	const ox = ARENA_ORIGIN[0]
	const oz = ARENA_ORIGIN[2]
	const solids = Array.map(ALL_BOX_SPECS, spec =>
		makeBox({
			a: spec.a,
			hx: spec.hx,
			hz: spec.hz,
			stand: spec.stand,
			x: ox + spec.x,
			y0: spec.y0,
			y1: spec.y1,
			z: oz + spec.z
		})
	)
	const standBoxes = Array.filter(solids, Struct.get('stand'))
	// 4-ring grapple chain: West Tower -> North Terrace -> East Archway Roof -> South-East Tower.
	// Every link satisfies Hook's 3-22 m reach and >0.4 facing dot product, and all 4 are reachable from center court.
	const rings: readonly IronRing[] = [
		ironRing([ox - 12, 3.05, oz + 11.2], [ox - 14, 2.4, oz + 12]),
		ironRing([ox, TERRACE_TOP + 0.72, oz + STAIRS_END_Z - 0.15], [ox, TERRACE_TOP, oz + STAIRS_END_Z + 1.88]),
		ironRing([ox + 11.5, ARCH_TOP + 0.65, oz + 4.2], [ox + 14, ARCH_TOP, oz + 3]),
		ironRing([ox + 13.2, 2.85, oz - 10], [ox + 14, 2.2, oz - 12])
	]

	return {
		back: Function.constFalse,
		boxes: ALL_BOX_SPECS,
		braziers: BRAZIER_COORDS,
		encounters: [],
		exposure: Function.constant(0),
		floor(x, z, y) {
			if (Math.abs(x - ox) >= HALF || Math.abs(z - oz) >= HALF) return -Infinity
			const ground = arenaGroundHeight(x, z)
			const ceiling = y + STEP_HEIGHT
			const best = Array.reduce(standBoxes, ground <= ceiling ? ground : -Infinity, (highest, box) =>
				box.y1 <= ceiling && box.y1 > highest && box.covers(x, z) ? box.y1 : highest
			)
			return best === -Infinity ? Infinity : best
		},
		ground: arenaGroundHeight,
		near(x, z, radius) {
			return Array.filter(solids, solid => exactHypot(solid.centre.x - x, solid.centre.z - z) < solid.far + radius)
		},
		rain: stagedRain,
		rest: Option.none(),
		ride: Function.constFalse,
		rings,
		roof(x, z, y) {
			const lx = x - ox
			const lz = z - oz
			if (
				Number.between(lx, {maximum: 16.5, minimum: 11.5}) &&
				Number.between(lz, {maximum: 7, minimum: -1}) &&
				y < ARCH_CEILING
			) {
				return ARCH_CEILING
			}
			return Infinity
		},
		slick(x, z) {
			return inSlickSlope(x - ox, z - oz)
		},
		solids,
		start: {foe: {x: ox, y: 0, yaw: Math.PI, z: oz + 6}, hero: {x: ox, y: 0, yaw: 0, z: oz}},
		surface: Function.constant('stone'),
		sweep: Function.constVoid,
		tick: Function.constVoid,
		water: (x, z) => (inWaterBasin(x - ox, z - oz) ? WATER_LEVEL : -Infinity),
		wind: gustOf
	}
}

type QuadInput = {
	readonly corners: readonly [Vec3, Vec3, Vec3, Vec3]
	readonly dye: Vec3
	readonly mat: number
	readonly normal: Vec3
	readonly shade: number
}

type TriInput = {
	readonly corners: readonly [Vec3, Vec3, Vec3]
	readonly dye: Vec3
	readonly mat: number
	readonly normal: Vec3
	readonly shade: number
}

type BoxInput = {
	readonly angle: number
	readonly cx: number
	readonly cz: number
	readonly dye: Vec3
	readonly hx: number
	readonly hz: number
	readonly mat: number
	readonly y0: number
	readonly y1: number
}

class MeshBuilder {
	private readonly verts: number[] = []
	private readonly normals: number[] = []
	private readonly dyes: number[] = []
	private readonly shades: number[] = []
	private readonly mats: number[] = []
	private readonly indices: number[] = []

	private put(p: Vec3, normal: Vec3, dye: Vec3, shade: number, mat: number) {
		const idx = this.verts.length / 3
		const v = this.verts.length
		this.verts[v] = p[0]
		this.verts[Number.increment(v)] = p[1]
		this.verts[v + 2] = p[2]
		this.normals[v] = normal[0]
		this.normals[Number.increment(v)] = normal[1]
		this.normals[v + 2] = normal[2]
		this.dyes[v] = dye[0]
		this.dyes[Number.increment(v)] = dye[1]
		this.dyes[v + 2] = dye[2]
		this.shades[idx] = shade
		this.mats[idx] = mat
		return idx
	}

	tri(input: TriInput) {
		const a = this.put(input.corners[0], input.normal, input.dye, input.shade, input.mat)
		const b = this.put(input.corners[1], input.normal, input.dye, input.shade, input.mat)
		const c = this.put(input.corners[2], input.normal, input.dye, input.shade, input.mat)
		const n = this.indices.length
		this.indices[n] = a
		this.indices[Number.increment(n)] = b
		this.indices[n + 2] = c
	}

	quad(input: QuadInput) {
		const base = this.verts.length / 3
		for (const p of input.corners) this.put(p, input.normal, input.dye, input.shade, input.mat)
		const n = this.indices.length
		this.indices[n] = base
		this.indices[Number.increment(n)] = Number.increment(base)
		this.indices[n + 2] = base + 2
		this.indices[n + 3] = base
		this.indices[n + 4] = base + 2
		this.indices[n + 5] = base + 3
	}

	box(input: BoxInput) {
		const c = Math.cos(input.angle)
		const s = Math.sin(input.angle)
		function corner(lx: number, y: number, lz: number) {
			return Tuple.make(input.cx + lx * c - lz * s, y, input.cz + lx * s + lz * c)
		}
		function norm(nx: number, ny: number, nz: number) {
			return Tuple.make(nx * c - nz * s, ny, nx * s + nz * c)
		}
		const p000 = corner(-input.hx, input.y0, -input.hz)
		const p100 = corner(input.hx, input.y0, -input.hz)
		const p101 = corner(input.hx, input.y0, input.hz)
		const p001 = corner(-input.hx, input.y0, input.hz)
		const p010 = corner(-input.hx, input.y1, -input.hz)
		const p110 = corner(input.hx, input.y1, -input.hz)
		const p111 = corner(input.hx, input.y1, input.hz)
		const p011 = corner(-input.hx, input.y1, input.hz)
		this.quad({corners: [p010, p011, p111, p110], dye: input.dye, mat: input.mat, normal: [0, 1, 0], shade: 1})
		this.quad({corners: [p000, p100, p101, p001], dye: input.dye, mat: input.mat, normal: [0, -1, 0], shade: 0.65})
		this.quad({corners: [p000, p100, p110, p010], dye: input.dye, mat: input.mat, normal: norm(0, 0, -1), shade: 0.82})
		this.quad({corners: [p101, p001, p011, p111], dye: input.dye, mat: input.mat, normal: norm(0, 0, 1), shade: 0.86})
		this.quad({corners: [p001, p000, p010, p011], dye: input.dye, mat: input.mat, normal: norm(-1, 0, 0), shade: 0.78})
		this.quad({corners: [p100, p101, p111, p110], dye: input.dye, mat: input.mat, normal: norm(1, 0, 0), shade: 0.9})
	}

	finish() {
		const count = this.verts.length / 3
		const vertex = new Uint8Array(count * 32)
		const floats = new Float32Array(vertex.buffer)
		const words = new Uint32Array(vertex.buffer)
		forRange(0, count, i => {
			const v = i * 3
			const f = i * 8
			const x = this.verts[v] ?? 0
			const y = this.verts[Number.increment(v)] ?? 0
			const z = this.verts[v + 2] ?? 0
			floats[f] = x
			floats[Number.increment(f)] = y
			floats[f + 2] = z
			vertex[f * 4 + 12] = Number.round((this.normals[v] ?? 0) * 127, 0)
			vertex[f * 4 + 13] = Number.round((this.normals[Number.increment(v)] ?? 1) * 127, 0)
			vertex[f * 4 + 14] = Number.round((this.normals[v + 2] ?? 0) * 127, 0)
			floats[f + 4] = x * 0.8 + y * 0.5
			floats[f + 5] = z * 0.8 + y * 0.6
			vertex[f * 4 + 24] = Number.round(clamp((this.dyes[v] ?? 0.5) / 1.275) * 255, 0)
			vertex[f * 4 + 25] = Number.round(clamp((this.dyes[Number.increment(v)] ?? 0.5) / 1.275) * 255, 0)
			vertex[f * 4 + 26] = Number.round(clamp((this.dyes[v + 2] ?? 0.5) / 1.275) * 255, 0)
			vertex[f * 4 + 27] = Number.round(clamp(this.shades[i] ?? 1) * 255, 0)
			words[f + 7] = this.mats[i] ?? 3
		})
		return {index: new Uint32Array(this.indices), vertex}
	}
}

function floorTileDye(cx: number, cz: number, ix: number, iz: number) {
	const dist = Math.hypot(cx, cz)
	// Subtle inlaid stone 5 m distance rings (5 m, 10 m, 15 m) and center cross in the sparring court.
	if (
		dist < 16.5 &&
		(Math.abs(dist - 5) < 0.45 ||
			Math.abs(dist - 10) < 0.45 ||
			Math.abs(dist - 15) < 0.45 ||
			(Math.abs(cx) < 0.6 && Math.abs(cz) < 1.5) ||
			(Math.abs(cz) < 0.6 && Math.abs(cx) < 1.5))
	) {
		return [0.43, 0.4, 0.37] as const satisfies Vec3
	}
	return (ix + iz) % 2 === 0
		? ([0.56, 0.53, 0.49] as const satisfies Vec3)
		: ([0.51, 0.49, 0.45] as const satisfies Vec3)
}

export function devArenaStretch(arena: DevArena): StretchRenderBody {
	const mesh = new MeshBuilder()

	// Grounded outer stone courtyard apron outside the walls so there is no void drop-off.
	const apron = HALF + 44
	mesh.quad({
		corners: [
			[-apron, -0.35, -apron],
			[-apron, -0.35, apron],
			[apron, -0.35, apron],
			[apron, -0.35, -apron]
		],
		dye: [0.38, 0.37, 0.35],
		mat: 3,
		normal: [0, 1, 0],
		shade: 0.9
	})

	// Playable arena floor in 2 m × 2 m tiles (depressed in the water bay, inlaid 5 m markings in the court).
	const tile = 2
	const cells = Math.ceil((HALF * 2) / tile)
	forRange(0, cells, ix => {
		forRange(0, cells, iz => {
			const x0 = -HALF + ix * tile
			const z0 = -HALF + iz * tile
			const x1 = Number.min(HALF, x0 + tile)
			const z1 = Number.min(HALF, z0 + tile)
			const cx = (x0 + x1) / 2
			const cz = (z0 + z1) / 2
			const inWater = inWaterBasin(cx, cz)
			const y = inWater ? WATER_FLOOR : 0
			mesh.quad({
				corners: [
					[x0, y, z0],
					[x0, y, z1],
					[x1, y, z1],
					[x1, y, z0]
				],
				dye: inWater ? [0.36, 0.41, 0.42] : floorTileDye(cx, cz, ix, iz),
				mat: inWater ? 2 : 3,
				normal: [0, 1, 0],
				shade: 1
			})
		})
	})

	// Vertical curb lining the depressed water basin perimeter.
	const rimDye: Vec3 = [0.42, 0.41, 0.39]
	mesh.quad({
		corners: [
			[WATER_X0, WATER_FLOOR, WATER_Z0],
			[WATER_X1, WATER_FLOOR, WATER_Z0],
			[WATER_X1, 0, WATER_Z0],
			[WATER_X0, 0, WATER_Z0]
		],
		dye: rimDye,
		mat: 3,
		normal: [0, 0, 1],
		shade: 0.82
	})
	mesh.quad({
		corners: [
			[WATER_X1, WATER_FLOOR, WATER_Z1],
			[WATER_X0, WATER_FLOOR, WATER_Z1],
			[WATER_X0, 0, WATER_Z1],
			[WATER_X1, 0, WATER_Z1]
		],
		dye: rimDye,
		mat: 3,
		normal: [0, 0, -1],
		shade: 0.82
	})
	mesh.quad({
		corners: [
			[WATER_X0, WATER_FLOOR, WATER_Z1],
			[WATER_X0, WATER_FLOOR, WATER_Z0],
			[WATER_X0, 0, WATER_Z0],
			[WATER_X0, 0, WATER_Z1]
		],
		dye: rimDye,
		mat: 3,
		normal: [1, 0, 0],
		shade: 0.85
	})
	mesh.quad({
		corners: [
			[WATER_X1, WATER_FLOOR, WATER_Z0],
			[WATER_X1, WATER_FLOOR, WATER_Z1],
			[WATER_X1, 0, WATER_Z1],
			[WATER_X1, 0, WATER_Z0]
		],
		dye: rimDye,
		mat: 3,
		normal: [-1, 0, 0],
		shade: 0.78
	})

	// Solid-sided stairs
	forRange(0, STEP_COUNT, step => {
		const y1 = Number.increment(step) * STEP_RISE
		const z0 = STAIRS_START_Z + step * STEP_RUN
		mesh.box({
			angle: 0,
			cx: 0,
			cz: z0 + STEP_RUN / 2,
			dye: [0.66, 0.6, 0.53],
			hx: STAIRS_HALF_X,
			hz: STEP_RUN / 2,
			mat: 4,
			y0: 0,
			y1
		})
	})

	// Enclosed ramp next to stairs (solid top + side skirts + back face)
	const rampDz = STAIRS_END_Z - STAIRS_START_Z
	const rampLen = Math.hypot(rampDz, TERRACE_TOP)
	const rampDye: Vec3 = [0.62, 0.56, 0.5]
	mesh.quad({
		corners: [
			[RAMP_X0, 0, STAIRS_START_Z],
			[RAMP_X0, TERRACE_TOP, STAIRS_END_Z],
			[RAMP_X1, TERRACE_TOP, STAIRS_END_Z],
			[RAMP_X1, 0, STAIRS_START_Z]
		],
		dye: rampDye,
		mat: 4,
		normal: [0, rampDz / rampLen, -TERRACE_TOP / rampLen],
		shade: 0.96
	})
	mesh.tri({
		corners: [
			[RAMP_X0, 0, STAIRS_END_Z],
			[RAMP_X0, 0, STAIRS_START_Z],
			[RAMP_X0, TERRACE_TOP, STAIRS_END_Z]
		],
		dye: rampDye,
		mat: 4,
		normal: [-1, 0, 0],
		shade: 0.78
	})
	mesh.tri({
		corners: [
			[RAMP_X1, 0, STAIRS_START_Z],
			[RAMP_X1, 0, STAIRS_END_Z],
			[RAMP_X1, TERRACE_TOP, STAIRS_END_Z]
		],
		dye: rampDye,
		mat: 4,
		normal: [1, 0, 0],
		shade: 0.88
	})
	mesh.quad({
		corners: [
			[RAMP_X1, 0, STAIRS_END_Z],
			[RAMP_X0, 0, STAIRS_END_Z],
			[RAMP_X0, TERRACE_TOP, STAIRS_END_Z],
			[RAMP_X1, TERRACE_TOP, STAIRS_END_Z]
		],
		dye: rampDye,
		mat: 4,
		normal: [0, 0, 1],
		shade: 0.84
	})

	// Slick wet basalt slope rising out of the water bay (solid top + side skirts + back face)
	const slickDx = SLICK_X1 - SLICK_X0
	const slickDy = SLICK_TOP - WATER_FLOOR
	const slickLen = Math.hypot(slickDx, slickDy)
	const slickDye: Vec3 = [0.32, 0.37, 0.36]
	mesh.quad({
		corners: [
			[SLICK_X0, WATER_FLOOR, SLICK_Z0],
			[SLICK_X0, WATER_FLOOR, SLICK_Z1],
			[SLICK_X1, SLICK_TOP, SLICK_Z1],
			[SLICK_X1, SLICK_TOP, SLICK_Z0]
		],
		dye: slickDye,
		mat: 7,
		normal: [-slickDy / slickLen, slickDx / slickLen, 0],
		shade: 0.94
	})
	mesh.tri({
		corners: [
			[SLICK_X0, WATER_FLOOR, SLICK_Z0],
			[SLICK_X1, WATER_FLOOR, SLICK_Z0],
			[SLICK_X1, SLICK_TOP, SLICK_Z0]
		],
		dye: slickDye,
		mat: 7,
		normal: [0, 0, -1],
		shade: 0.8
	})
	mesh.tri({
		corners: [
			[SLICK_X1, WATER_FLOOR, SLICK_Z1],
			[SLICK_X0, WATER_FLOOR, SLICK_Z1],
			[SLICK_X1, SLICK_TOP, SLICK_Z1]
		],
		dye: slickDye,
		mat: 7,
		normal: [0, 0, 1],
		shade: 0.85
	})
	mesh.quad({
		corners: [
			[SLICK_X1, WATER_FLOOR, SLICK_Z0],
			[SLICK_X1, WATER_FLOOR, SLICK_Z1],
			[SLICK_X1, SLICK_TOP, SLICK_Z1],
			[SLICK_X1, SLICK_TOP, SLICK_Z0]
		],
		dye: slickDye,
		mat: 7,
		normal: [1, 0, 0],
		shade: 0.88
	})

	// All structural boxes, walls, archway piers/roof, towers, cover blocks and brazier pedestals
	for (const spec of arena.boxes) {
		mesh.box({
			angle: spec.a,
			cx: spec.x,
			cz: spec.z,
			dye: spec.dye,
			hx: spec.hx,
			hz: spec.hz,
			mat: spec.mat,
			y0: spec.y0,
			y1: spec.y1
		})
	}

	// Glowing ember caps atop each brazier pedestal
	for (const brazier of arena.braziers) {
		mesh.box({
			angle: 0,
			cx: brazier[0],
			cz: brazier[2],
			dye: [1.15, 0.48, 0.16],
			hx: 0.24,
			hz: 0.24,
			mat: 4,
			y0: brazier[1] + 1.35,
			y1: brazier[1] + 1.56
		})
	}

	// Forged dark-iron grapple rings & wall brackets (never floating red cubes)
	const iron: Vec3 = [0.22, 0.21, 0.23]
	const bracket: Vec3 = [0.35, 0.31, 0.28]
	const ringR = 0.22
	const ringT = 0.045
	for (const ring of arena.rings) {
		const cx = ring.at.x - ARENA_ORIGIN[0]
		const cy = ring.at.y - ARENA_ORIGIN[1]
		const cz = ring.at.z - ARENA_ORIGIN[2]
		const yaw = Math.atan2(ring.out.x, ring.out.z)
		const px = Math.cos(yaw)
		const pz = -Math.sin(yaw)
		mesh.box({
			angle: yaw,
			cx: cx - ring.out.x * 0.16,
			cz: cz - ring.out.z * 0.16,
			dye: bracket,
			hx: 0.16,
			hz: 0.08,
			mat: 7,
			y0: cy - 0.14,
			y1: cy + 0.14
		})
		mesh.box({
			angle: yaw,
			cx,
			cz,
			dye: iron,
			hx: ringR,
			hz: ringT,
			mat: 7,
			y0: cy + ringR - ringT,
			y1: cy + ringR + ringT
		})
		mesh.box({
			angle: yaw,
			cx,
			cz,
			dye: iron,
			hx: ringR,
			hz: ringT,
			mat: 7,
			y0: cy - ringR - ringT,
			y1: cy - ringR + ringT
		})
		mesh.box({
			angle: yaw,
			cx: cx - px * (ringR - ringT),
			cz: cz - pz * (ringR - ringT),
			dye: iron,
			hx: ringT,
			hz: ringT,
			mat: 7,
			y0: cy - ringR,
			y1: cy + ringR
		})
		mesh.box({
			angle: yaw,
			cx: cx + px * (ringR - ringT),
			cz: cz + pz * (ringR - ringT),
			dye: iron,
			hx: ringT,
			hz: ringT,
			mat: 7,
			y0: cy - ringR,
			y1: cy + ringR
		})
	}

	const built = mesh.finish()

	// Dedicated water surface layer for the shallow basin (rendered by the real `river` water pipeline).
	const waterMesh = new MeshBuilder()
	waterMesh.quad({
		corners: [
			[WATER_X0, WATER_LEVEL, WATER_Z0],
			[WATER_X0, WATER_LEVEL, WATER_Z1],
			[WATER_X1, WATER_LEVEL, WATER_Z1],
			[WATER_X1, WATER_LEVEL, WATER_Z0]
		],
		dye: [0.24, 0.45, 0.52],
		mat: 0,
		normal: [0, 1, 0],
		shade: 1
	})
	const waterBuilt = waterMesh.finish()

	// Warm night point lamps at each brazier (consumed by Lanterns.update in engine.ts).
	const lampData = new Float32Array(arena.braziers.length * 4)
	Array.forEach(arena.braziers, (brazier, i) => {
		lampData.set([brazier[0], brazier[1] + 2.1, brazier[2], 1.35], i * 4)
	})

	return {
		lamps: Option.some(lampData),
		layers: [
			{
				draws: [
					{
						balls: bounds(built.vertex, built.index, 0, built.index.length),
						c: Option.some<Vec3>([0, 1.5, 0]),
						count: built.index.length,
						far: false,
						first: 0,
						from: 0,
						horizon: 0,
						owner: 0,
						pigment: 0,
						planes: planes(built.vertex, built.index, 0, built.index.length),
						r: 95,
						ring: 0,
						to: 1,
						visible: true
					} satisfies DrawCall
				],
				faces: indexFaces(built.vertex, built.index, ARENA_ORIGIN),
				index: Option.some(built.index),
				kind: 'land',
				vertex: built.vertex
			} satisfies TerrainLayer,
			{
				draws: [
					{
						balls: bounds(waterBuilt.vertex, waterBuilt.index, 0, waterBuilt.index.length),
						c: Option.some<Vec3>([-16, WATER_LEVEL, -16]),
						count: waterBuilt.index.length,
						far: false,
						first: 0,
						from: 0,
						horizon: 0,
						owner: 0,
						pigment: 0,
						planes: planes(waterBuilt.vertex, waterBuilt.index, 0, waterBuilt.index.length),
						r: 10,
						ring: 0,
						to: 1,
						visible: true
					} satisfies DrawCall
				],
				faces: indexFaces(waterBuilt.vertex, waterBuilt.index, ARENA_ORIGIN),
				index: Option.some(waterBuilt.index),
				kind: 'water',
				vertex: waterBuilt.vertex
			} satisfies TerrainLayer
		],
		light: Option.none(),
		mid: ARENA_ORIGIN,
		origin: ARENA_ORIGIN,
		seaLevel: WATER_LEVEL,
		sheets: ['turf', 'mud', 'granite', 'sandstone', 'track', 'sand', 'basalt'],
		wind: [0.84, 0.54]
	}
}
