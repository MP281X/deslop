import {Array, Number, Tuple, pipe} from 'effect'

import {clamp, forRange} from './math.ts'
import type {Vec3} from './math.ts'

type Segment = {
	readonly at: Vec3
	readonly long: number
	readonly rise: number
	readonly start: number
	readonly x: number
	readonly z: number
}

// The middle of the way through a place, in metres.
export class Line {
	readonly long: number
	private readonly segments: Array.NonEmptyReadonlyArray<Segment>

	constructor(points: readonly Vec3[]) {
		const [long, segments] = pipe(
			points,
			Array.zip(Array.drop(points, 1)),
			Array.mapAccum(0, (start, ends) => {
				const [from, to] = ends
				const x = to[0] - from[0]
				const z = to[2] - from[2]
				const size = Math.hypot(x, z)
				const segment = {
					at: from,
					long: size,
					rise: (to[1] - from[1]) / size,
					start,
					x: x / size,
					z: z / size
				} satisfies Segment
				return Tuple.make(start + size, segment)
			})
		)
		this.long = long
		this.segments = Array.isReadonlyArrayNonEmpty(segments)
			? segments
			: [{at: [0, 0, 0], long: 0, rise: 0, start: 0, x: 0, z: 1}]
	}

	// How far along the line its point number `index` lies.
	startOf(index: number) {
		return this.segments[index]?.start ?? this.long
	}

	private segment(along: number, low: number, high: number): Segment {
		const middle = Math.floor((high + low) / 2)
		const one = this.segments[middle] ?? Array.headNonEmpty(this.segments)
		if (middle === low) return one
		return along < one.start ? this.segment(along, low, middle) : this.segment(along, middle, high)
	}
	place(along: number, aside = 0, lift = 0) {
		const segment = this.segment(along, 0, this.segments.length)
		const by = along - segment.start
		return [
			segment.at[0] + segment.x * by - segment.z * aside,
			segment.at[1] + segment.rise * by + lift,
			segment.at[2] + segment.z * by + segment.x * aside
		] satisfies Vec3
	}

	// How far along, how far to its right, and how far away from it a point is.
	closest(x: number, z: number) {
		const best = {along: 0, aside: 0, far: Infinity}
		// The survey runs due south by one metre per row. Even right at the rail the nearest segment is at most eight rows away.
		const row = clamp(
			Math.floor(Array.headNonEmpty(this.segments).at[2] - z),
			0,
			Number.decrement(this.segments.length)
		)
		forRange(Number.max(0, row - 9), Number.min(this.segments.length, row + 10), index => {
			const one = this.segments[index] ?? Array.headNonEmpty(this.segments)
			const u = x - one.at[0]
			const v = z - one.at[2]
			const by = clamp(u * one.x + v * one.z, 0, one.long)
			const across = u - one.x * by
			const ahead = v - one.z * by
			const far = across * across + ahead * ahead
			if (far < best.far) {
				best.far = far
				best.along = one.start + by
				best.aside = ahead * one.x - across * one.z
			}
		})
		return {along: best.along, aside: best.aside, far: Math.sqrt(best.far)}
	}

	// Which way the line runs there, as an angle a runner looks along.
	angle(along: number, back = 1, ahead = 1) {
		const from = this.place(along - back)
		const to = this.place(along + ahead)
		return Math.atan2(from[0] - to[0], from[2] - to[2])
	}
}
