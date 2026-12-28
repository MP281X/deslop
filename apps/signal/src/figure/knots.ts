// Points that remember where they were a picture ago, which is all their speed there is.
import {Number} from 'effect'

import {f32, forRange} from '#rules/math.ts'
import type {Vec} from '#rules/vector.ts'

export class Knots {
	readonly points: Float32Array<ArrayBuffer>
	protected readonly old: Float32Array<ArrayBuffer>

	constructor(count: number) {
		this.points = new Float32Array(count * 3)
		this.old = new Float32Array(count * 3)
	}

	// Everything a body that is somewhere else at once takes along.
	carry(x: number, y: number, z: number) {
		forRange(0, this.points.length, j => {
			const by = j % 3 === 0 ? x : y
			const push = j % 3 === 2 ? z : by
			this.points[j] = f32(this.points, j) + push
			this.old[j] = f32(this.old, j) + push
		})
	}

	// Asleep, a point stays where it was.
	protected doze(share: number, start: number, end: number) {
		forRange(start, end, j => {
			this.points[j] = f32(this.points, j) + (f32(this.old, j) - f32(this.points, j)) * share
		})
	}

	// On the ground a point is held at that height and rubs along it.
	protected ground(j: number, low: number, rub: number) {
		if (f32(this.points, Number.increment(j)) >= low) return
		this.points[Number.increment(j)] = low
		this.old[j] = f32(this.old, j) + (f32(this.points, j) - f32(this.old, j)) * rub
		this.old[j + 2] = f32(this.old, j + 2) + (f32(this.points, j + 2) - f32(this.old, j + 2)) * rub
	}

	protected nudge(j: number, way: Vec, share: number) {
		this.points[j] = f32(this.points, j) + way.x * share
		this.points[Number.increment(j)] = f32(this.points, Number.increment(j)) + way.y * share
		this.points[j + 2] = f32(this.points, j + 2) + way.z * share
	}

	// The way from one point to another.
	protected way(out: Vec, from: number, to: number) {
		return out.put(
			f32(this.points, to) - f32(this.points, from),
			f32(this.points, Number.increment(to)) - f32(this.points, Number.increment(from)),
			f32(this.points, to + 2) - f32(this.points, from + 2)
		)
	}
}
