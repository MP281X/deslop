// The door against what stands there: box against box, on the axes of both and across each pair of them. An upright post
// counts as the box round it. Things that break are no walls to it.
import {Array, Tuple} from 'effect'

import {larger, smaller} from './math.ts'
import type {Solid} from './solid.ts'
import type {Quat} from './vector.ts'
import {Vec} from './vector.ts'

// Half the size of its two leaves, and how far their middle is before the one between his hands.
export const LEAF = new Vec(1.02, 1.42, 0.19)
export const FORE = 0.09
// Metres from its middle to its furthest corner.
const REACH = 1.88

export type Stand = {
	// Height up to which nothing is in its way.
	readonly above: number
	readonly place: Vec
	readonly turn: Quat
}

// From how far to how far along a line there is a place no further than `wide` from the middle: nowhere if the first is
// beyond the second.
function between(at: number, along: number, wide: number) {
	if (Math.abs(along) < 1e-8) return Math.abs(at) > wide ? Tuple.make(1, 0) : Tuple.make(-Infinity, Infinity)
	const from = (at - wide) / along
	const to = (at + wide) / along
	return Tuple.make(smaller(from, to), larger(from, to))
}

// The same for a ball and the leaves, on all their axes.
export function within(at: Vec, along: Vec, radius: number) {
	const x = between(at.x, along.x, LEAF.x + radius)
	const y = between(at.y, along.y, LEAF.y + radius)
	const z = between(at.z, along.z, LEAF.z + radius)
	return {from: larger(larger(x[0], y[0]), z[0]), to: smaller(smaller(x[1], y[1]), z[1])}
}

function spread(axes: readonly [Vec, Vec, Vec], half: Vec, along: Vec) {
	return (
		half.x * Math.abs(axes[0].dot(along)) +
		half.y * Math.abs(axes[1].dot(along)) +
		half.z * Math.abs(axes[2].dot(along))
	)
}

export class Barrier {
	// How deep it is in what it met, the shortest way out, and how low its lower rim is.
	bottom = 0
	depth = 0
	readonly push = new Vec()
	private readonly axes = [new Vec(), new Vec(), new Vec()] as const
	private readonly centre = new Vec()
	private readonly delta = new Vec()
	private readonly normal = new Vec()

	first(solids: readonly Solid[], stand: Stand) {
		const [right, up, front] = this.axes
		right.put(1, 0, 0).turn(stand.turn)
		up.put(0, 1, 0).turn(stand.turn)
		front.put(0, 0, 1).turn(stand.turn)
		this.centre.sum(stand.place, front, FORE)
		const high = LEAF.x * Math.abs(right.y) + LEAF.y * Math.abs(up.y) + LEAF.z * Math.abs(front.y)
		this.bottom = this.centre.y - high
		return Array.findFirst(
			solids,
			solid =>
				!solid.prop &&
				solid.y1 > stand.above &&
				solid.y1 > this.bottom &&
				solid.y0 < this.centre.y + high &&
				solid.beside(stand.place.x, stand.place.z, REACH) &&
				this.meets(solid)
		)
	}

	private meets(solid: Solid) {
		this.delta.difference(this.centre, solid.centre)
		this.depth = 1e9
		return (
			Array.every(
				solid.axes,
				(axis, nth) => this.overlaps(solid, axis) && this.overlaps(solid, this.axes[nth] ?? axis)
			) &&
			Array.every(solid.axes, axis => Array.every(this.axes, own => this.overlaps(solid, this.normal.cross(axis, own))))
		)
	}

	private overlaps(solid: Solid, along: Vec) {
		const square = along.dot(along)
		if (square < 1e-10) return true
		const apart = this.delta.dot(along)
		const space = spread(this.axes, LEAF, along) + spread(solid.axes, solid.half, along) - Math.abs(apart)
		if (space <= 0) return false
		if (space * space < this.depth * this.depth * square) {
			const length = Math.sqrt(square)
			this.depth = space / length
			this.push.scaled(along, (apart < 0 ? -1 : 1) / length)
		}
		return true
	}
}
