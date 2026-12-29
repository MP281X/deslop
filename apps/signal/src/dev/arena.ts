// Dedicated isolated Dev map: flat fighting floor, stairs, raised terrace, obstacles and iron hook rings.
// Built procedurally on the existing TerrainLayer renderer with zero shader changes.
import {Array, Function, Number, Option, Struct, Tuple} from 'effect'

import type {Scenery} from '#hands/city-view.ts'
import {indexFaces} from '#render/faces.ts'
import type {DrawCall, StretchRenderBody, TerrainLayer} from '#render/streams.ts'
import {exactHypot} from '#rules/exact.ts'
import {STEP_HEIGHT, ironRing} from '#rules/land.ts'
import type {IronRing, Land, SpawnPoint} from '#rules/land.ts'
import {clamp, forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {makeBox, makePost} from '#rules/solid.ts'
import type {Solid} from '#rules/solid.ts'
import {bounds, planes} from '#stretch/bounds.ts'

// Placed far from Lisbon so neither Lisbon trees nor sea planes appear inside the Dev map.
const HALF = 26
const STEP_COUNT = 12
const STEP_RISE = 0.17
const STEP_RUN = 0.36
const STAIRS_START_Z = 9
const TERRACE_END_Z = 21
const STAIRS_HALF_X = 3.2
const RAMP_X0 = 4.2
const RAMP_X1 = 8.4
const POST_COORDS: readonly (readonly [number, number])[] = [
	[-6.5, -3.5],
	[6.5, -3.5],
	[-6.5, 4.5],
	[6.5, 4.5]
]
const STAIRS_END_Z = STAIRS_START_Z + STEP_COUNT * STEP_RUN
const TERRACE_TOP = STEP_COUNT * STEP_RISE

export const ARENA_ORIGIN: Vec3 = [-2000, 0, -2000]

export type ArenaPlace = {readonly name: string; readonly spot: SpawnPoint}

export const ARENA_PLACES: readonly ArenaPlace[] = [
	{name: 'CENTER', spot: {x: ARENA_ORIGIN[0], y: 0, yaw: 0, z: ARENA_ORIGIN[2]}},
	{name: 'STAIRS', spot: {x: ARENA_ORIGIN[0], y: 0, yaw: 0, z: ARENA_ORIGIN[2] + 6}},
	{name: 'TERRACE', spot: {x: ARENA_ORIGIN[0], y: TERRACE_TOP, yaw: Math.PI, z: ARENA_ORIGIN[2] + 16.5}},
	{name: 'RING', spot: {x: ARENA_ORIGIN[0] - 8, y: 0, yaw: -0.4, z: ARENA_ORIGIN[2] + 6}},
	{name: 'OBSTACLES', spot: {x: ARENA_ORIGIN[0] + 10, y: 0, yaw: -Math.PI / 2, z: ARENA_ORIGIN[2] - 8}}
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

const OBSTACLE_SPECS: readonly BoxSpec[] = [
	// Terrace deck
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
	// Low step-up block
	{a: 0, dye: [0.68, 0.58, 0.48], hx: 1.8, hz: 1.4, mat: 4, stand: true, x: 9, y0: 0, y1: 0.45, z: -4},
	// Medium cover block
	{a: 0.35, dye: [0.58, 0.54, 0.5], hx: 1.6, hz: 1.1, mat: 3, stand: true, x: 11, y0: 0, y1: 1.15, z: -10},
	// Tall sightline wall
	{a: -0.25, dye: [0.54, 0.51, 0.49], hx: 2.8, hz: 0.45, mat: 3, stand: false, x: -10, y0: 0, y1: 3.1, z: -8},
	// Hook target tower on west side
	{a: 0, dye: [0.62, 0.55, 0.47], hx: 1.9, hz: 1.9, mat: 4, stand: true, x: -11, y0: 0, y1: 2.2, z: 11}
]

export type DevArena = Land &
	Scenery & {
		readonly boxes: readonly BoxSpec[]
		readonly posts: readonly (readonly [number, number])[]
		readonly solids: readonly Solid[]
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
	return 0
}

export function createDevArena(): DevArena {
	const ox = ARENA_ORIGIN[0]
	const oz = ARENA_ORIGIN[2]
	const obstacleSolids = Array.map(OBSTACLE_SPECS, spec =>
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
	const walls: readonly Solid[] = [
		makeBox({hx: HALF + 0.5, hz: 0.5, stand: false, x: ox, y0: -1, y1: 3.2, z: oz - HALF - 0.5}),
		makeBox({hx: HALF + 0.5, hz: 0.5, stand: false, x: ox, y0: -1, y1: 3.2, z: oz + HALF + 0.5}),
		makeBox({hx: 0.5, hz: HALF + 0.5, stand: false, x: ox - HALF - 0.5, y0: -1, y1: 3.2, z: oz}),
		makeBox({hx: 0.5, hz: HALF + 0.5, stand: false, x: ox + HALF + 0.5, y0: -1, y1: 3.2, z: oz})
	]
	const posts = Array.map(POST_COORDS, pair => makePost({r: 0.28, x: ox + pair[0], y0: -0.5, y1: 3.2, z: oz + pair[1]}))
	const standBoxes = Array.filter(obstacleSolids, Struct.get('stand'))
	const solids = [...obstacleSolids, ...walls, ...posts]
	const rings: readonly IronRing[] = [
		ironRing([ox, TERRACE_TOP + 0.65, oz + STAIRS_END_Z - 0.1], [ox, TERRACE_TOP, oz + STAIRS_END_Z + 1.5]),
		ironRing([ox - 11, 2.75, oz + 9.05], [ox - 11, 2.2, oz + 11])
	]

	return {
		back: Function.constFalse,
		boxes: OBSTACLE_SPECS,
		encounters: [],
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
		near: (x, z, radius) =>
			Array.filter(solids, solid => exactHypot(solid.centre.x - x, solid.centre.z - z) < solid.far + radius),
		posts: POST_COORDS,
		ride: Function.constFalse,
		rings,
		roof: Function.constant(Infinity),
		slick: Function.constFalse,
		solids,
		start: {foe: {x: ox, y: 0, yaw: Math.PI, z: oz + 6}, hero: {x: ox, y: 0, yaw: 0, z: oz}},
		sweep: Function.constVoid,
		tick: Function.constVoid,
		water: () => -Infinity
	}
}

type QuadInput = {
	readonly corners: readonly [Vec3, Vec3, Vec3, Vec3]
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
	private verts: readonly number[] = []
	private normals: readonly number[] = []
	private dyes: readonly number[] = []
	private shades: readonly number[] = []
	private mats: readonly number[] = []
	private indices: readonly number[] = []

	quad(input: QuadInput) {
		const base = this.verts.length / 3
		for (const p of input.corners) {
			this.verts = [...this.verts, p[0], p[1], p[2]]
			this.normals = [...this.normals, input.normal[0], input.normal[1], input.normal[2]]
			this.dyes = [...this.dyes, input.dye[0], input.dye[1], input.dye[2]]
			this.shades = Array.append(this.shades, input.shade)
			this.mats = Array.append(this.mats, input.mat)
		}
		this.indices = [...this.indices, base, Number.increment(base), base + 2, base, base + 2, base + 3]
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

export function devArenaStretch(arena: DevArena): StretchRenderBody {
	const mesh = new MeshBuilder()
	// Flat tiled arena floor in 4m×4m patches so distance shading and shadows stay crisp.
	const tile = 4
	const cells = Math.ceil((HALF * 2) / tile)
	forRange(0, cells, ix => {
		forRange(0, cells, iz => {
			const x0 = -HALF + ix * tile
			const z0 = -HALF + iz * tile
			const x1 = Number.min(HALF, x0 + tile)
			const z1 = Number.min(HALF, z0 + tile)
			mesh.quad({
				corners: [
					[x0, 0, z0],
					[x0, 0, z1],
					[x1, 0, z1],
					[x1, 0, z0]
				],
				dye: (ix + iz) % 2 === 0 ? [0.56, 0.53, 0.49] : [0.5, 0.48, 0.45],
				mat: 3,
				normal: [0, 1, 0],
				shade: 1
			})
		})
	})
	// Perimeter walls
	const wallDye: Vec3 = [0.46, 0.43, 0.41]
	mesh.box({angle: 0, cx: 0, cz: -HALF - 0.5, dye: wallDye, hx: HALF + 0.5, hz: 0.5, mat: 3, y0: -0.5, y1: 2.8})
	mesh.box({angle: 0, cx: 0, cz: HALF + 0.5, dye: wallDye, hx: HALF + 0.5, hz: 0.5, mat: 3, y0: -0.5, y1: 2.8})
	mesh.box({angle: 0, cx: -HALF - 0.5, cz: 0, dye: wallDye, hx: 0.5, hz: HALF + 0.5, mat: 3, y0: -0.5, y1: 2.8})
	mesh.box({angle: 0, cx: HALF + 0.5, cz: 0, dye: wallDye, hx: 0.5, hz: HALF + 0.5, mat: 3, y0: -0.5, y1: 2.8})
	// Stairs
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
	// Side ramp next to stairs
	const rampMidX = (RAMP_X0 + RAMP_X1) / 2
	const rampHalfX = (RAMP_X1 - RAMP_X0) / 2
	const rampSlope = Math.hypot(STAIRS_END_Z - STAIRS_START_Z, TERRACE_TOP)
	mesh.quad({
		corners: [
			[rampMidX - rampHalfX, 0, STAIRS_START_Z],
			[rampMidX - rampHalfX, TERRACE_TOP, STAIRS_END_Z],
			[rampMidX + rampHalfX, TERRACE_TOP, STAIRS_END_Z],
			[rampMidX + rampHalfX, 0, STAIRS_START_Z]
		],
		dye: [0.62, 0.56, 0.5],
		mat: 4,
		normal: [0, (STAIRS_END_Z - STAIRS_START_Z) / rampSlope, -TERRACE_TOP / rampSlope],
		shade: 0.95
	})
	// Obstacles & terrace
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
	// Pillar posts
	for (const post of arena.posts) {
		mesh.box({angle: 0, cx: post[0], cz: post[1], dye: [0.48, 0.45, 0.43], hx: 0.28, hz: 0.28, mat: 3, y0: 0, y1: 3.2})
	}
	// Visual brackets for iron hook rings
	for (const ring of arena.rings) {
		mesh.box({
			angle: 0,
			cx: ring.at.x - ARENA_ORIGIN[0],
			cz: ring.at.z - ARENA_ORIGIN[2],
			dye: [0.88, 0.34, 0.2],
			hx: 0.24,
			hz: 0.24,
			mat: 3,
			y0: ring.at.y - 0.14,
			y1: ring.at.y + 0.14
		})
	}

	const built = mesh.finish()
	return {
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
						r: 45,
						ring: 0,
						to: 1,
						visible: true
					} satisfies DrawCall
				],
				faces: indexFaces(built.vertex, built.index, ARENA_ORIGIN),
				index: Option.some(built.index),
				kind: 'land',
				vertex: built.vertex
			} satisfies TerrainLayer
		],
		light: Option.none(),
		mid: ARENA_ORIGIN,
		origin: ARENA_ORIGIN,
		seaLevel: -100,
		sheets: ['turf', 'mud', 'granite', 'sandstone', 'track', 'sand', 'basalt'],
		wind: [0.84, 0.54]
	}
}
