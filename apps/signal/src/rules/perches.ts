// Where a rope takes hold of what was built: ridges, pier heads and the crowns of arches, wherever nothing stands on them.
import {Array, Option, Order, Predicate, pipe} from 'effect'

import {gripOn} from './land.ts'
import type {Solid} from './solid.ts'
import {Vec} from './vector.ts'

const byHeight = Order.mapInput(Order.Number, (wall: Solid) => -wall.y1)
export function perches(walls: readonly Solid[]) {
	const tops = pipe(
		walls,
		Array.filter(
			wall =>
				(wall.name === 'roof' || wall.name === 'stump' || wall.name === 'perch') &&
				wall.stand &&
				!Array.some(walls, other => other.y1 > wall.y1 && other.covers(wall.centre.x, wall.centre.z))
		),
		Array.sort(byHeight)
	)
	const [first] = tops
	const second = Array.findFirst(tops, wall =>
		Predicate.isNotUndefined(first) && wall.centre.distance(first.centre) > 14 ? Option.some(wall) : Option.none()
	)
	return Array.map([...Array.take(tops, 1), ...Option.toArray(second)], wall => {
		// Over the long side of the ridge.
		const out = wall.half.x < wall.half.z ? wall.axes[0] : wall.axes[2]
		return {at: gripOn(wall, out), out, to: new Vec(wall.centre.x, wall.y1, wall.centre.z)}
	})
}
