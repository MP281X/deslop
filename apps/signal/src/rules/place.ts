import {Array, Number, Option, Tuple, pipe} from 'effect'

import type {Ground} from './ground.ts'
import type {Line} from './line.ts'
import type {Vec3} from './math.ts'

// Right and back of the start, so nobody stands in somebody else.
const ROWS = [
	[0, 0],
	[-1.3, 0.7],
	[1.3, 0.7],
	[0, 1.5],
	[-1.3, 2.2],
	[1.3, 2.2],
	[0, 3],
	[-1.3, 3.7]
] as const

// Where the enemy of a place waits, and from where on a runner is drawn into the fight.
export type Site = {
	// The middle of the fight and the way its own axes are turned: its x runs down the road, its z to the right of that.
	readonly at: Vec3
	// So far along the line a fight begins, so near the enemy.
	readonly from: number
	readonly gap: number
	readonly isLevel: (y: number) => boolean
	readonly to: number
	readonly yaw: number
}

// How the camera reads a place: metres along its line.
export type Lens = {
	readonly angle: number
	readonly gate: number
	readonly mouth: Vec3
	// Aim and tilt of the opening picture on a narrow screen, where the usual ones cut it off.
	readonly narrow: Option.Option<readonly [number, number]>
	// The opening picture stands so much further back on a narrow screen, and leans.
	readonly pull: number
	// Between these the camera begins to look for the enemy.
	readonly seeksFrom: number
	readonly seeksTo: number
}

export type Place = {
	readonly ground: Ground
	// One road between edges somebody can fall over.
	readonly isRoad: boolean
	readonly lens: Lens
	readonly line: Line
	readonly site: Site
	// x, y, z, aim and tilt.
	readonly start: readonly [number, number, number, number, number]
}

// A point of the site's own axes in the world, on the level of its middle.
export function toWorld(site: Site, x: number, z: number) {
	const sin = Math.sin(site.yaw)
	const cos = Math.cos(site.yaw)
	return [site.at[0] - sin * x + cos * z, site.at[1], site.at[2] - cos * x - sin * z] satisfies Vec3
}

// The height somebody stands at there.
export function heightAt(place: Place, x: number, z: number) {
	const road = place.line.place(place.line.closest(x, z).along)[1]
	const floor = place.ground.under(x, road + 0.313, z, 0.062)
	return Option.isSome(floor.kind) ? floor.level : road
}

// Where a body in a fight stands once it is out of the walls.
export function standOn(
	place: Place,
	at: {readonly x: number; readonly y: number; readonly z: number},
	radius: number
) {
	const free = place.ground.free({isAirborne: false, isBeyond: false, radius, x: at.x, y: at.y, z: at.z})
	return [free.x, heightAt(place, free.x, free.z), free.z] satisfies Vec3
}

// Where one of us comes in: as near to their own spot as the ground allows.
export function startOf(place: Place, id: number) {
	const [x, y, z, aim, tilt] = place.start
	const spot = ROWS[Number.decrement(id) % ROWS.length] ?? ROWS[0]
	const sin = Math.sin(aim)
	const cos = Math.cos(aim)
	return pipe(
		[1, 0.75, 0.5, 0.25],
		Array.map(share =>
			Tuple.make(x + (spot[0] * cos + spot[1] * sin) * share, y, z + (spot[1] * cos - spot[0] * sin) * share, aim, tilt)
		),
		Array.findFirst(at => {
			const floor = place.ground.under(at[0], y + 0.31, at[2], -0.3)
			return place.ground.isInside(at[0], at[2]) && Option.isSome(floor.kind) && Math.abs(floor.level - y) < 0.4
		}),
		Option.getOrElse(() => place.start)
	)
}
