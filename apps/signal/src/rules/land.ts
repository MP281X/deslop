// Continuous land contract shared by server, phone, moves, camera and stretches (cast/walk/contract.md).
// Metres, +Y up, +X east, +Z south. No mirror anywhere.
import {Array, MutableRef, Number, Option, Predicate, Schema} from 'effect'

import {exactCos, exactHypot, exactSin, exactTan} from './exact.ts'
import {forRange} from './math.ts'
import type {Vec3} from './math.ts'

const TEST_WIDE = 6
const RAD = Math.PI / 180
const RAMP_TOP = 8 * exactTan(20 * RAD)
const TERRACE_TOP = RAMP_TOP + 0.17 * 12
const DROP_LOW = TERRACE_TOP - 3
const PROFILE: readonly (readonly [number, number])[] = [
	[-20, 0],
	[8, 0],
	[16, RAMP_TOP],
	[20, RAMP_TOP]
]
export const BODY_RADIUS = 0.34
export const STEP_HEIGHT = 0.35

export type SpawnPoint = {readonly x: number; readonly yaw: number; readonly z: number}
export type LandStart = {readonly foe: SpawnPoint; readonly hero: SpawnPoint}

const Vec3Schema = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite])

export type Solid = typeof Solid.Type
export const Solid = Schema.TaggedUnion({
	Box: {
		a: Schema.Finite,
		cos: Schema.Finite,
		hx: Schema.Finite,
		hz: Schema.Finite,
		name: Schema.String,
		sin: Schema.Finite,
		stand: Schema.Boolean,
		x: Schema.Finite,
		y0: Schema.Finite,
		y1: Schema.Finite,
		z: Schema.Finite
	},
	Post: {
		name: Schema.String,
		r: Schema.Finite,
		x: Schema.Finite,
		y0: Schema.Finite,
		y1: Schema.Finite,
		z: Schema.Finite
	},
	Slanted: {
		c: Vec3Schema,
		d: Schema.Tuple([Vec3Schema, Vec3Schema, Vec3Schema]),
		h: Vec3Schema,
		name: Schema.String,
		y0: Schema.Finite,
		y1: Schema.Finite
	}
})

export type BoxSolid = Extract<Solid, {readonly _tag: 'Box'}>
export type PostSolid = Extract<Solid, {readonly _tag: 'Post'}>

export type SolidHit = {readonly d: number; readonly x: number; readonly y: number; readonly z: number}

export type Land = {
	readonly floor: (x: number, z: number, y: number) => number
	readonly near: (x: number, z: number, radius: number) => readonly Solid[]
	readonly normal: Option.Option<(x: number, z: number, y: number) => Vec3>
	readonly start: LandStart
	readonly tick: Option.Option<(tick: number) => void>
	readonly water: Option.Option<(x: number, z: number) => number>
}

export type BoxOptions = {
	readonly a?: number
	readonly hx: number
	readonly hz: number
	readonly name?: string
	readonly stand?: boolean
	readonly x: number
	readonly y0: number
	readonly y1: number
	readonly z: number
}

export function makeBox(options: BoxOptions): BoxSolid {
	const angle = options.a ?? 0
	return Solid.cases.Box.make({
		a: angle,
		cos: exactCos(angle),
		hx: options.hx,
		hz: options.hz,
		name: options.name ?? 'box',
		sin: exactSin(angle),
		stand: options.stand ?? true,
		x: options.x,
		y0: options.y0,
		y1: options.y1,
		z: options.z
	})
}

export type PostOptions = {
	readonly name?: string
	readonly r: number
	readonly x: number
	readonly y0: number
	readonly y1: number
	readonly z: number
}

export function makePost(options: PostOptions): PostSolid {
	return Solid.cases.Post.make({
		name: options.name ?? 'post',
		r: options.r,
		x: options.x,
		y0: options.y0,
		y1: options.y1,
		z: options.z
	})
}

function distanceToPost(solid: PostSolid, x: number, y: number, z: number) {
	const px = x - solid.x
	const py = y - (solid.y0 + solid.y1) * 0.5
	const pz = z - solid.z
	const hy = (solid.y1 - solid.y0) * 0.5
	const radial = exactHypot(px, pz)
	const safeRadial = Number.max(radial, 1e-6)
	const u = radial - solid.r
	const v = Math.abs(py) - hy
	const sy = py < 0 ? -1 : 1
	if (u <= 0 && v <= 0) {
		return u > v ? {d: u, x: px / safeRadial, y: 0, z: pz / safeRadial} : {d: v, x: 0, y: sy, z: 0}
	}
	const ou = Number.max(u, 0)
	const ov = Number.max(v, 0)
	const safeDist = Number.max(exactHypot(ou, ov), 1e-6)
	return {
		d: exactHypot(ou, ov),
		x: ((px / safeRadial) * ou) / safeDist,
		y: (sy * ov) / safeDist,
		z: ((pz / safeRadial) * ou) / safeDist
	}
}

function distanceToOrientedBox(center: Vec3, half: Vec3, axes: readonly [Vec3, Vec3, Vec3], point: Vec3) {
	const px = point[0] - center[0]
	const py = point[1] - center[1]
	const pz = point[2] - center[2]
	const [ax, ay, az] = axes
	const lx = px * ax[0] + py * ax[1] + pz * ax[2]
	const ly = px * ay[0] + py * ay[1] + pz * ay[2]
	const lz = px * az[0] + py * az[1] + pz * az[2]
	const u = Math.abs(lx) - half[0]
	const v = Math.abs(ly) - half[1]
	const w = Math.abs(lz) - half[2]
	const sx = lx < 0 ? -1 : 1
	const sy = ly < 0 ? -1 : 1
	const sz = lz < 0 ? -1 : 1
	if (u <= 0 && v <= 0 && w <= 0) {
		if (u >= v && u >= w) return {d: u, x: sx * ax[0], y: sx * ax[1], z: sx * ax[2]}
		if (v >= w) return {d: v, x: sy * ay[0], y: sy * ay[1], z: sy * ay[2]}
		return {d: w, x: sz * az[0], y: sz * az[1], z: sz * az[2]}
	}
	const ou = Number.max(u, 0)
	const ov = Number.max(v, 0)
	const ow = Number.max(w, 0)
	const dist = exactHypot(ou, ov, ow)
	const safeDist = Number.max(dist, 1e-6)
	const nx = (ou * sx) / safeDist
	const ny = (ov * sy) / safeDist
	const nz = (ow * sz) / safeDist
	return {
		d: dist,
		x: nx * ax[0] + ny * ay[0] + nz * az[0],
		y: nx * ax[1] + ny * ay[1] + nz * az[1],
		z: nx * ax[2] + ny * ay[2] + nz * az[2]
	}
}

// Signed distance from a 3D point to a solid, negative inside, with the shortest unit normal out.
export function distanceToSolid(solid: Solid, x: number, y: number, z: number): SolidHit {
	if (Predicate.isTagged(solid, 'Post')) return distanceToPost(solid, x, y, z)
	if (Predicate.isTagged(solid, 'Box')) {
		return distanceToOrientedBox(
			[solid.x, (solid.y0 + solid.y1) * 0.5, solid.z],
			[solid.hx, (solid.y1 - solid.y0) * 0.5, solid.hz],
			[
				[solid.cos, 0, solid.sin],
				[0, 1, 0],
				[-solid.sin, 0, solid.cos]
			],
			[x, y, z]
		)
	}
	return distanceToOrientedBox(solid.c, solid.h, solid.d, [x, y, z])
}

function profileHeight(z: number) {
	const clamped = Number.max(z, -20)
	const found = MutableRef.make(PROFILE[Number.decrement(PROFILE.length)]?.[1] ?? 0)
	const done = MutableRef.make(false)
	forRange(1, PROFILE.length, index => {
		if (done.current) return
		const prev = PROFILE[Number.decrement(index)]
		const curr = PROFILE[index]
		if (Predicate.isNotUndefined(prev) && Predicate.isNotUndefined(curr) && clamped < curr[0]) {
			found.current = prev[1] + ((curr[1] - prev[1]) * (clamped - prev[0])) / (curr[0] - prev[0])
			done.current = true
		}
	})
	return found.current
}

export function testGroundHeight(x: number, z: number) {
	if (z < 20) return profileHeight(z)
	if (z < 20 + 12 * 0.3) return RAMP_TOP + 0.17 * Number.increment(Math.floor((z - 20) / 0.3))
	if (z < 36) return TERRACE_TOP
	if (z < 60) {
		const blend = Number.min(1, (z - 36) / 4)
		return DROP_LOW + 0.5 * exactSin((z - 36) * 0.5) * blend + 0.35 * exactSin(x * 0.6 + z * 0.2) * blend
	}
	const base = DROP_LOW + 0.5 * exactSin(12) + 0.35 * exactSin(x * 0.6 + 12)
	return z < 68 ? base + (z - 60) * exactTan(38 * RAD) : base + 8 * exactTan(38 * RAD)
}

export function createTestLand(): Land & {readonly solids: readonly Solid[]} {
	const ledges: readonly BoxSolid[] = [
		makeBox({hx: 1.6, hz: 1.6, x: 2.5, y0: TERRACE_TOP, y1: Number.increment(TERRACE_TOP), z: 29}),
		makeBox({a: 0.4, hx: 1.2, hz: 1.2, x: -2.8, y0: TERRACE_TOP, y1: TERRACE_TOP + 0.6, z: 31}),
		makeBox({a: 0.3, hx: 0.8, hz: 0.5, x: -2, y0: 0, y1: 0.3, z: 4}),
		makeBox({a: 0.7, hx: 1, hz: 1, x: 3, y0: DROP_LOW - 2, y1: DROP_LOW + 1.3, z: 46}),
		makeBox({hx: TEST_WIDE, hz: 1, x: 0, y0: Number.decrement(DROP_LOW), y1: TERRACE_TOP - 0.001, z: 35})
	]
	const sideWalls = Array.flatMap([-1, 1] as const, side =>
		Array.makeBy(25, index => {
			const z = -18 + index * 4
			const h = testGroundHeight(side * TEST_WIDE, z)
			return makeBox({hx: 0.3, hz: 2, stand: false, x: side * (TEST_WIDE + 0.3), y0: h - 4, y1: h + 3.4, z})
		})
	)
	const endWalls: readonly BoxSolid[] = [
		makeBox({hx: TEST_WIDE + 0.6, hz: 0.3, stand: false, x: 0, y0: -2, y1: 3, z: -20.3}),
		makeBox({hx: TEST_WIDE + 0.6, hz: 0.3, stand: false, x: 0, y0: TERRACE_TOP - 8, y1: TERRACE_TOP + 12, z: 80.3})
	]
	const posts = Array.flatMap([2, 12, 25, 40, 52, 64] as const, z =>
		Array.map([-4.4, 4.4] as const, x => {
			const h = testGroundHeight(x, z)
			return makePost({r: 0.16, x, y0: Number.decrement(h), y1: h + 2.4, z})
		})
	)
	const boxes: readonly BoxSolid[] = [...ledges, ...sideWalls, ...endWalls]
	const solids: readonly Solid[] = [...boxes, ...posts]
	return {
		floor(x, z, y) {
			const ground = testGroundHeight(x, z)
			const ceiling = y + STEP_HEIGHT
			const inside = Math.abs(x) < TEST_WIDE + 0.6 && z > -20.6 && z < 80.6
			const best = MutableRef.make(inside && ground <= ceiling ? ground : -Infinity)
			for (const box of boxes) {
				if (box.stand && box.y1 <= ceiling && box.y1 > best.current) {
					const dx = x - box.x
					const dz = z - box.z
					if (Math.abs(dx * box.cos + dz * box.sin) <= box.hx && Math.abs(dz * box.cos - dx * box.sin) <= box.hz) {
						best.current = box.y1
					}
				}
			}
			return best.current === -Infinity && inside ? Infinity : best.current
		},
		near(x, z, radius) {
			return Array.filter(solids, solid => {
				if (Predicate.isTagged(solid, 'Slanted')) {
					const span = exactHypot(solid.h[0], solid.h[2])
					return exactHypot(solid.c[0] - x, solid.c[2] - z) < span + radius
				}
				const span = Predicate.isTagged(solid, 'Post') ? solid.r : exactHypot(solid.hx, solid.hz)
				return exactHypot(solid.x - x, solid.z - z) < span + radius
			})
		},
		normal: Option.none(),
		solids,
		start: {foe: {x: 0, yaw: Math.PI, z: 6}, hero: {x: 0, yaw: 0, z: 0}},
		tick: Option.none(),
		water: Option.none()
	}
}
