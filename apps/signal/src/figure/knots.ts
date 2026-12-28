// Points that remember where they were a picture ago, which is all their speed there is.
import {Number} from 'effect'

import {atNum, forRange} from '#rules/math.ts'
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
		const by = [x, y, z]
		for (const points of [this.points, this.old]) {
			forRange(0, points.length, j => {
				points[j] = atNum(points, j) + atNum(by, j % 3)
			})
		}
	}

	// Asleep, a point stays where it was.
	protected doze(share: number, start: number, end: number) {
		forRange(start, end, j => {
			this.points[j] = atNum(this.points, j) + (atNum(this.old, j) - atNum(this.points, j)) * share
		})
	}

	// On the ground a point is held at that height and rubs along it.
	protected ground(j: number, low: number, rub: number) {
		if (atNum(this.points, Number.increment(j)) >= low) return
		this.points[Number.increment(j)] = low
		this.old[j] = atNum(this.old, j) + (atNum(this.points, j) - atNum(this.old, j)) * rub
		this.old[j + 2] = atNum(this.old, j + 2) + (atNum(this.points, j + 2) - atNum(this.old, j + 2)) * rub
	}

	protected nudge(j: number, way: Vec, share: number) {
		this.points[j] = atNum(this.points, j) + way.x * share
		this.points[Number.increment(j)] = atNum(this.points, Number.increment(j)) + way.y * share
		this.points[j + 2] = atNum(this.points, j + 2) + way.z * share
	}

	// The way from one point to another.
	protected way(out: Vec, from: number, to: number) {
		return out.put(
			atNum(this.points, to) - atNum(this.points, from),
			atNum(this.points, Number.increment(to)) - atNum(this.points, Number.increment(from)),
			atNum(this.points, to + 2) - atNum(this.points, from + 2)
		)
	}
}
