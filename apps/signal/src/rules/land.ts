// Metres, +Y up, +X east, +Z south. No mirror anywhere.
import {Array, Function, MutableRef, Number, Option, Predicate, Schema} from 'effect'

// Shared collision and movement contract for server, browser and camera.
import type {Country} from './country.ts'
import {exactHypot, exactSin, exactTan} from './exact.ts'
import {forRange} from './math.ts'
import type {Vec3} from './math.ts'
import {makeBox, makePost} from './solid.ts'
import type {Solid} from './solid.ts'
import {Vec} from './vector.ts'
import {gustAt, rainAt} from './weather.ts'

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
// First ring index after the fixed landmark slots.
export const FIELD_RINGS = 32
export const BODY_RADIUS = 0.34
export const STEP_HEIGHT = 0.35

export type SpawnPoint = {readonly x: number; readonly y: number; readonly yaw: number; readonly z: number}
export type LandStart = {readonly foe: SpawnPoint; readonly hero: SpawnPoint}

// What carries whoever stands there: how far it went in the last step, how it turned, and its speed. `id` is above 0.
export type Ride = {dx: number; dy: number; dz: number; id: number; turn: number; vx: number; vy: number; vz: number}

// Where a hold takes the hook, on the face of something solid, which way that looks, and where whoever throws lands.
export type IronRing = {readonly at: Vec; readonly out: Vec; readonly to: Vec}

export function ironRing(at: Vec3, to: Vec3): IronRing {
	return {at: new Vec(...at), out: new Vec(at[0] - to[0], 0, at[2] - to[2]).unit(), to: new Vec(...to)}
}

// The rope bites the side that looks at him, just under the top, never the air above or beside it.
export function gripOn(solid: Solid | Vec, out: Vec) {
	// A cliff has no box: the sampled point already lies on the terrain.
	if (solid instanceof Vec) return new Vec(solid.x, solid.y + 0.03, solid.z)
	// On a fractured slab the enclosing box extends beyond the stone.
	// Intersect the outward ray with the first convex rim plane instead.
	if (solid.polygon) {
		const reach = Array.reduce(solid.outline, Infinity, (limit, edge) => {
			const dot = edge.nx * out.x + edge.nz * out.z
			return dot > 0 ? Number.min(limit, (0.03 - edge.out(solid.centre.x, solid.centre.z)) / dot) : limit
		})
		return new Vec(solid.centre.x, solid.y1 - 0.2, solid.centre.z).add(out, reach)
	}
	const [right, , front] = solid.axes
	const deep =
		solid.radius > 0
			? solid.radius
			: Math.abs(right.x * out.x + right.z * out.z) * solid.half.x +
				Math.abs(front.x * out.x + front.z * out.z) * solid.half.z
	return new Vec(solid.centre.x, solid.y1 - 0.2, solid.centre.z).add(out, deep + 0.03)
}

export type SurfaceKind = typeof SurfaceKind.Type
export const SurfaceKind = Schema.Literals(['earth', 'sand', 'stone'])

// A place for a fight, and which kind of enemy stands there.
export type Encounter = {
	readonly at: SpawnPoint
	readonly kind: number
	readonly radius: number
	readonly sand: boolean
	// Another stands there as soon as nobody sees the fallen one. Who does not stay leaves it empty for a while.
	readonly stays: boolean
}
export type LandPlace = {readonly name: string; readonly spot: SpawnPoint}
export type Land = {
	readonly back: (at: Vec) => boolean
	readonly country: Option.Option<Country>
	readonly encounters: readonly Encounter[]
	// Exposed cliff/bridge wind factor from 0 (sheltered) to 1 (open ridge/bridge).
	readonly exposure: (x: number, z: number, y: number) => number
	// The highest place to stand on up to a step above `y`: minus infinity over a void, infinity inside the earth.
	readonly floor: (x: number, z: number, y: number) => number
	// The bare ground, with nothing built on it.
	readonly ground: (x: number, z: number) => number
	readonly near: (x: number, z: number, radius: number) => readonly Solid[]
	readonly places: readonly LandPlace[]
	// Deterministic rain intensity (0..1) on the shared weather clock.
	readonly rain: (seconds: number) => number
	readonly ride: (at: {readonly x: number; readonly y: number; readonly z: number}, out: Ride) => boolean
	readonly rings: readonly IronRing[]
	readonly roof: (x: number, z: number, y: number) => number
	// Too smooth to stand on where it is steep.
	readonly slick: (x: number, z: number, y: number) => boolean
	readonly start: LandStart
	// Physical ground material underfoot.
	readonly surface: (x: number, z: number, y: number) => SurfaceKind
	readonly sweep: (at: Vec, alt: number) => void
	readonly tick: (tick: number) => void
	// The height of the water there, minus infinity where there is none.
	readonly water: (x: number, z: number) => number
	// Deterministic wind gust intensity (0..1) on the shared weather clock.
	readonly wind: (seconds: number) => number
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
	const ledges: readonly Solid[] = [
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
	const endWalls: readonly Solid[] = [
		makeBox({hx: TEST_WIDE + 0.6, hz: 0.3, stand: false, x: 0, y0: -2, y1: 3, z: -20.3}),
		makeBox({hx: TEST_WIDE + 0.6, hz: 0.3, stand: false, x: 0, y0: TERRACE_TOP - 8, y1: TERRACE_TOP + 12, z: 80.3})
	]
	const posts = Array.flatMap([2, 12, 25, 40, 52, 64] as const, z =>
		Array.map([-4.4, 4.4] as const, x => {
			const h = testGroundHeight(x, z)
			return makePost({r: 0.16, x, y0: Number.decrement(h), y1: h + 2.4, z})
		})
	)
	const boxes = [...ledges, ...sideWalls, ...endWalls]
	const solids = [...boxes, ...posts]
	return {
		back: Function.constFalse,
		country: Option.none(),
		encounters: [],
		exposure: Function.constant(0),
		floor(x, z, y) {
			const ground = testGroundHeight(x, z)
			const ceiling = y + STEP_HEIGHT
			const inside = Math.abs(x) < TEST_WIDE + 0.6 && z > -20.6 && z < 80.6
			const best = MutableRef.make(inside && ground <= ceiling ? ground : -Infinity)
			for (const box of boxes) {
				if (box.stand && box.y1 <= ceiling && box.y1 > best.current && box.covers(x, z)) best.current = box.y1
			}
			return best.current === -Infinity && inside ? Infinity : best.current
		},
		ground: testGroundHeight,
		near: (x, z, radius) =>
			Array.filter(solids, solid => exactHypot(solid.centre.x - x, solid.centre.z - z) < solid.far + radius),
		places: [],
		rain: rainAt,
		ride: Function.constFalse,
		rings: [ironRing([2.5, TERRACE_TOP + 0.65, 27.3], [2.5, Number.increment(TERRACE_TOP), 29])],
		roof: Function.constant(Infinity),
		slick: Function.constFalse,
		solids,
		start: {foe: {x: 0, y: 0, yaw: Math.PI, z: 6}, hero: {x: 0, y: 0, yaw: 0, z: 0}},
		surface: Function.constant('stone'),
		sweep: Function.constVoid,
		tick: Function.constVoid,
		water: () => -Infinity,
		wind: gustAt
	}
}
