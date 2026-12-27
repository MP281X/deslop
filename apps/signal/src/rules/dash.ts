import {Array, Number, Option, pipe} from 'effect'

import type {Ground} from './ground.ts'
import {clamp, lerp} from './math.ts'
import type {Vec3} from './math.ts'

const LONG = 4.5

export type Flat = {readonly x: number; readonly z: number}
type Spot = {readonly far: number; readonly isLast: boolean; readonly x: number; readonly y: number; readonly z: number}
type Course = {readonly around: Option.Option<Flat>; readonly ground: Ground; readonly way: readonly [number, number]}

// One step of the way: slid along walls and around the enemy, or nothing where it would stop, gain or fall.
function onward(course: Course, from: Spot) {
	if (from.isLast || from.far >= LONG - 0.00001) return Option.none()
	const size = Number.min(0.09, LONG - from.far)
	const straight = {x: from.x + size * course.way[0], z: from.z + size * course.way[1]}
	// So close to the enemy it goes round.
	const wish = pipe(
		course.around,
		Option.map(one => ({far: Math.hypot(straight.x - one.x, straight.z - one.z), one})),
		Option.filter(near => near.far < 1.702 && near.far > 0.0001),
		Option.match({
			onNone: () => straight,
			onSome: near => {
				const by = Number.decrement(1.702 / near.far)
				return {x: straight.x + by * (straight.x - near.one.x), z: straight.z + by * (straight.z - near.one.z)}
			}
		})
	)
	const next = course.ground.free({...wish, isAirborne: false, isBeyond: false, radius: 0.451, y: from.y})
	const dx = next.x - from.x
	const dz = next.z - from.z
	const moved = Math.hypot(dx, dz)
	if (moved < 0.003 || dx * course.way[0] + dz * course.way[1] < 0.00037 || moved > size + 0.004) return Option.none()
	const floor = course.ground.under(next.x, from.y + 0.32, next.z)
	if (!(Option.isSome(floor.kind) && floor.level >= from.y - 0.324 && floor.ceiling - floor.level >= 1.96)) {
		return Option.none()
	}
	const spot = {far: from.far + moved, isLast: moved < size * 0.24, x: next.x, y: floor.level, z: next.z} satisfies Spot
	return Option.some([spot, spot] as const)
}

// The whole of a dash is known before it begins, so it never ends in a wall or over an edge.
export class Dash {
	readonly isBlocked: boolean
	private readonly long: number
	private readonly path: Array.NonEmptyReadonlyArray<Spot>

	constructor(ground: Ground, from: Vec3, way: readonly [number, number], around: Option.Option<Flat>) {
		const long = Math.hypot(way[0], way[1])
		const floor = ground.under(from[0], from[1] + 0.33, from[2])
		const start = {
			far: 0,
			isLast: long === 0,
			x: from[0],
			y: Option.isSome(floor.kind) ? floor.level : from[1],
			z: from[2]
		} satisfies Spot
		const course = {around, ground, way: [way[0] / long, way[1] / long]} satisfies Course
		const spots = Array.unfold<Spot, Spot>(start, spot => onward(course, spot))
		// Sliding along a wall it runs out of time before it runs out of way.
		this.path = [{...start, y: from[1]}, ...Array.take(spots, 64)]
		const farthest = Array.lastNonEmpty(this.path).far
		const extent = Option.isSome(around) ? Number.min(1.48, farthest) : farthest
		this.long = farthest < 0.146 ? 0 : extent
		this.isBlocked = this.long === 0
	}

	spotAt(elapsed: number) {
		const share = clamp(elapsed / 0.26)
		const far = this.long * share * (1 + 0.51 * (1 - share))
		const index = pipe(
			this.path,
			Array.findFirstIndex(spot => spot.far >= far),
			Option.getOrElse(() => Number.decrement(this.path.length))
		)
		const to = this.path[index] ?? Array.headNonEmpty(this.path)
		const from = this.path[Number.decrement(index)] ?? to
		const by = to.far > from.far ? clamp((far - from.far) / (to.far - from.far)) : 0
		return [lerp(from.x, to.x, by), lerp(from.y, to.y, by), lerp(from.z, to.z, by)] satisfies Vec3
	}
}
