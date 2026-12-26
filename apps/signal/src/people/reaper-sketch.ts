// The poses of the reaper, taken from drawings of him: thirty points each, in the drawing's own pixels from the ground under him.
import {Array, Number, Schema} from 'effect'

import file from './reaper-drawings.json' with {type: 'json'}
import {minus, mix} from './vectors.ts'

import {forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

export const LAST = 29
// Waist, neck, lower and upper pennant, then three corners and the crown of the mask.
export const HIPS = 0
export const NECK = 1
export const TIP = 2
export const TAIL = 3
export const TRAIL = 4
export const MASK = 5
export const CROWN = 8
// Hip, knee, ankle and foot of either leg; shoulder, elbow and wrist of either arm.
export const LEGS = [9, 13] as const
export const ARMS = [17, 20] as const
export const WRIST = 19
// The heel, the spine and the point of the sickle, the open finger, and three points of the band.
export const BLADE = 23
export const SPINE = 24
export const POINT = 25
export const FINGER = 26
export const CLOTH = 27

export const DrawingName = Schema.Literals(['cut', 'dust', 'reach', 'red', 'rest', 'sweep', 'thrown', 'white'])

export class Sketch {
	private readonly points = new Float64Array(Number.increment(LAST) * 3)

	constructor(points: readonly Vec3[] = []) {
		Array.forEach(points, (at, point) => {
			this.put(point, at)
		})
	}

	get(point: number) {
		const i = point * 3
		return [this.points[i] ?? 0, this.points[Number.increment(i)] ?? 0, this.points[i + 2] ?? 0] satisfies Vec3
	}

	put(point: number, at: Vec3) {
		this.points.set(at, point * 3)
	}

	// Moves the points from one to another, both counted.
	move(from: number, to: number, by: Vec3) {
		forRange(from, Number.increment(to), point => {
			const at = this.get(point)
			this.put(point, [at[0] + by[0], at[1] + by[1], at[2] + by[2]])
		})
	}
}

// oxlint-disable-next-line effecttsgo/schema-sync -- This file is part of the code, and the figures need it before anything is drawn.
export const DRAWINGS = Schema.decodeUnknownSync(
	Schema.Record(DrawingName, Schema.Array(Schema.Tuple([Schema.Int, Schema.Int, Schema.Int])))
)(file)

// Turns one point round another by the shorter way, and tells by how much.
function swing(
	sketch: Sketch,
	from: Sketch,
	to: Sketch,
	turn: {readonly follow: number; readonly pivot: number; readonly point: number; readonly share: number}
) {
	const u = minus(from.get(turn.point), from.get(turn.pivot))
	const v = minus(to.get(turn.point), to.get(turn.pivot))
	const start = Math.atan2(u[1], u[0])
	const off = Math.atan2(v[1], v[0]) - start - turn.follow
	const by = turn.follow + Math.atan2(Math.sin(off), Math.cos(off))
	const angle = start + by * turn.share
	const far = Math.hypot(u[0], u[1]) * (1 - turn.share) + Math.hypot(v[0], v[1]) * turn.share
	const pivot = sketch.get(turn.pivot)
	sketch.put(turn.point, [
		pivot[0] + far * Math.cos(angle),
		pivot[1] + far * Math.sin(angle),
		sketch.get(turn.point)[2]
	])
	return by
}

// Between two drawings the sickle turns as one thing: with its ends going straight it would fold up halfway. Its point follows the spine through the same half turn.
export function blend(from: Sketch, to: Sketch, share: number) {
	const sketch = new Sketch()
	forRange(0, Number.increment(LAST), point => {
		sketch.put(point, mix(from.get(point), to.get(point), share))
	})
	swing(sketch, from, to, {follow: 0, pivot: WRIST, point: BLADE, share})
	swing(sketch, from, to, {
		follow: swing(sketch, from, to, {follow: 0, pivot: BLADE, point: SPINE, share}),
		pivot: BLADE,
		point: POINT,
		share
	})
	return sketch
}
