// The walk of those who watch a road, there and back, while nobody disturbs them. It follows from the clock alone: whoever
// draws them from afar and whoever fights them has them in one place.
import {Array, Number, Option, Predicate, pipe} from 'effect'

import {exactHypot} from './exact.ts'
import {clamp, lerp, smaller} from './math.ts'
import type {Spot} from './math.ts'
import type {Leg} from './watershed.ts'

// Metres a second, as they walk.
const PACE = 1.4

// Along the road from a point of one leg for so many metres, or until it forks.
function trace(
	legs: readonly Leg[],
	at: Spot,
	k: number,
	options: {readonly left: number; readonly way: number}
): readonly Spot[] {
	const leg = legs[k]
	if (Predicate.isUndefined(leg)) return []
	const end = options.way < 0 ? leg : {x: leg.x + leg.dx, y: leg.y + leg.dy, z: leg.z + leg.dz}
	const far = exactHypot(end.x - at.x, end.z - at.z)
	if (far >= options.left) {
		const t = options.left / far
		return [{x: lerp(at.x, end.x, t), y: lerp(at.y, end.y, t), z: lerp(at.z, end.z, t)}]
	}
	const next = legs[k + options.way]
	const joint = options.way < 0 && Predicate.isNotUndefined(next) ? {x: next.x + next.dx, z: next.z + next.dz} : next
	const here = {x: end.x, y: end.y, z: end.z}
	return Predicate.isNotUndefined(joint) && exactHypot(joint.x - end.x, joint.z - end.z) < 0.1
		? [here, ...trace(legs, here, k + options.way, {...options, left: options.left - far})]
		: [here]
}

function lengthOf(path: readonly Spot[]) {
	return Number.sumAll(Array.zipWith(path, Array.drop(path, 1), (a, b) => exactHypot(b.x - a.x, b.z - a.z)))
}

// The stretch of road nearest to a place, so many metres to either side. None if the road is too far off or too short.
export function beatAlong(
	legs: readonly Leg[],
	place: {readonly x: number; readonly z: number},
	reach: {readonly off: number; readonly side: number}
) {
	return pipe(
		Array.map(legs, (leg, k) => {
			const t = clamp(((place.x - leg.x) * leg.dx + (place.z - leg.z) * leg.dz) / leg.length2)
			const at = {x: leg.x + leg.dx * t, y: leg.y + leg.dy * t, z: leg.z + leg.dz * t}
			return {at, far: exactHypot(at.x - place.x, at.z - place.z), k}
		}),
		Array.filter(one => one.far < reach.off),
		Option.liftPredicate(Array.isArrayNonEmpty),
		Option.map(near => {
			const from = Array.reduce(near, near[0], (best, one) => (one.far < best.far ? one : best))
			return {
				at: from.at,
				path: [
					...Array.reverse(trace(legs, from.at, from.k, {left: reach.side, way: -1})),
					from.at,
					...trace(legs, from.at, from.k, {left: reach.side, way: 1})
				]
			}
		}),
		Option.filter(beat => lengthOf(beat.path) > reach.side)
	)
}

// Where the `nth` of them is at this moment.
export function walkerAt(path: readonly Spot[], nth: number, seconds: number) {
	const length = lengthOf(path)
	// And four seconds to stand and look at either end.
	const lap = length / PACE + 4
	// Each a second and a half behind the one before.
	const gone = (seconds - nth * 1.5) / lap
	const lapNow = Math.floor(gone)
	const share = smaller(1, ((gone - lapNow) * lap * PACE) / length)
	const left = {far: (lapNow % 2 === 0 ? share : 1 - share) * length}
	return pipe(
		Array.zip(path, Array.drop(path, 1)),
		Array.findFirst(pair => {
			const [a, b] = pair
			const far = exactHypot(b.x - a.x, b.z - a.z)
			if (left.far > far) {
				left.far -= far
				return Option.none<Spot>()
			}
			const t = left.far / far
			return Option.some<Spot>({x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t)})
		}),
		Option.orElse(() => Array.last(path))
	)
}
