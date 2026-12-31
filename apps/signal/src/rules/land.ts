// Metres, +Y up, +X east, +Z south. No mirror anywhere.
import {Array, Number, Option, Schema} from 'effect'

// Shared collision and movement contract for server, browser and camera.
import type {Country} from './country.ts'
import type {Encounter} from './encounter.ts'
import type {Vec3} from './math.ts'
import type {Solid} from './solid.ts'
import {Vec} from './vector.ts'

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

export type LandPlace = {readonly name: string; readonly spot: SpawnPoint}
export type Land = {
	readonly back: (at: Vec) => boolean
	readonly country: Option.Option<Country>
	// The ones placed by hand, each at the index of its key. The country has its own.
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

// Whoever keeps the encounter with that key, wherever it was placed.
export function encounterAt(land: Land, key: number) {
	return key < land.encounters.length ? land.encounters[key] : Option.getOrUndefined(land.country)?.fight(key)
}
