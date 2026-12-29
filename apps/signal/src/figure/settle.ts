// The loading drawing and the game share a pose. In seven tenths of a second
// the joints travel straight to the living body and the pieces turn about them.
import {Array, Number, Option, Struct, Predicate, Record} from 'effect'

import {HERO_LOOK} from './looks.ts'
import opening from './opening.json' with {type: 'json'}
import {Wake} from './wake.ts'

import type {ActorPose} from '#render/cast.ts'
import type {CameraTuple} from '#render/engine.ts'
import {ease, f32, forRange, larger, lerp} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

const AXES = ['x', 'y', 'z'] as const
const DISTANCE = 6.78
const CENTRE = new Vec(0.66, 1.71, -0.18)
const FIRST = new Vec(
	CENTRE.x - Math.sin(-0.16) * DISTANCE * Math.cos(0.075),
	CENTRE.y + Math.sin(0.075) * DISTANCE,
	CENTRE.z - Math.cos(-0.16) * DISTANCE * Math.cos(0.075)
)
const BANDS = Record.fromIterableBy(opening.ribbons, Struct.get('name'))

// The drawing faces the viewer, in the opposite axes to the fight.
function blend(points: Float32Array, rest: readonly number[], by: Vec, share: number) {
	Array.forEach(AXES, (axis, row) => {
		const sign = row === 1 ? 1 : -1
		forRange(0, points.length / 3, point => {
			const i = point * 3 + row
			points.set([lerp(f32(points, i), by[axis] + sign * (rest[i] ?? 0), share)], i)
		})
	})
}

function jointAt(matrix: ArrayLike<number>, q: number, joint: readonly number[]) {
	return (
		(matrix[q] ?? 0) * (joint[0] ?? 0) +
		(matrix[Number.increment(q)] ?? 0) * (joint[1] ?? 0) +
		(matrix[q + 2] ?? 0) * (joint[2] ?? 0) +
		(matrix[q + 3] ?? 0)
	)
}

export class Arrival {
	private remaining = 1
	private readonly x = new Vec()
	private readonly y = new Vec()
	private readonly z = new Vec()
	private readonly joint = new Vec()
	private readonly base: Vec
	private readonly shareOf = new Float32Array(9)
	private share = 1
	constructor(start: {readonly x: number; readonly y: number; readonly z: number}) {
		this.base = new Vec(start.x, start.y, start.z)
	}
	// Render the authored starting pose before the movement data arrives.
	first(aspect: number, colour: number) {
		return {
			cam: this.lens([this.base.x, this.base.y, this.base.z, 0, 0, 0], this.base, aspect),
			pose: this.settle({
				cloth: Record.map(opening.cloth, points => new Float32Array(points.length)),
				colour,
				ink: 0,
				light: 0,
				line: Option.none(),
				pieces: new Float32Array(opening.pieces.length),
				ribbons: Array.map(opening.ribbons, band => ({
					name: band.name,
					points: new Float32Array(band.points.length),
					width: new Float32Array(band.width)
				})),
				tear: Option.none(),
				wake: Option.some(new Wake())
			})
		}
	}
	get gate() {
		return this.share
	}
	get marks() {
		return this.remaining <= 0.6
	}
	step(dt: number) {
		this.remaining = larger(0, this.remaining - dt / 0.7)
		this.share = ease(this.remaining)
	}

	// Interpolate the eye and the place it looks at separately, not two angles.
	lens(camera: CameraTuple, hip: Vec, aspect: number) {
		if (this.share === 0) return camera
		const [x, y, z, yaw, pitch, fov] = camera
		const eye = new Vec(x, y, z)
		const distance = hip.distance(eye)
		const at = new Vec(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch))
			.scale(distance)
			.add(eye)
		eye.between(eye, new Vec().sum(FIRST, this.base), this.share)
		at.between(at, new Vec().sum(CENTRE, this.base), this.share).add(eye, -1)
		return [
			eye.x,
			eye.y,
			eye.z,
			Math.atan2(at.x, at.z),
			Math.atan2(at.y, Math.hypot(at.x, at.z)),
			lerp(fov, ((aspect < 1 ? 56 : 50) * Math.PI) / 180, this.share)
		] as const satisfies CameraTuple
	}

	settle(pose: ActorPose) {
		if (this.share === 0) return pose
		Array.forEach(HERO_LOOK.joints, (joint, index) => this.place(pose.pieces, joint, index * 12))
		Record.map(opening.cloth, (rest, name) => {
			const points = pose.cloth[name]
			if (Predicate.isNotUndefined(points)) blend(points, rest, this.base, this.share)
		})
		const ribbons = Array.map(pose.ribbons, band => {
			const rest = BANDS[band.name]
			if (Predicate.isUndefined(rest)) return this.share > 0.5 ? {...band, width: new Float32Array(16)} : band
			blend(band.points, rest.points, this.base, this.share)
			return this.share === 1 ? {...band, width: new Float32Array(rest.width)} : band
		})
		return {...pose, ribbons}
	}

	private place(matrix: Float32Array, joint: readonly number[], start: number) {
		Array.forEach(AXES, (axis, row) => {
			const q = start + row * 4
			const sign = row === 1 ? 1 : -1
			const p = jointAt(matrix, q, joint)
			const a = jointAt(opening.pieces, q, joint)
			this.shareOf[6 + row] = lerp(p, this.base[axis] + sign * a, this.share)
			forRange(0, 2, column => {
				this.shareOf[column * 3 + row] = lerp(
					f32(matrix, q + column),
					sign * (opening.pieces[q + column] ?? 0),
					this.share
				)
			})
		})
		Array.forEach(AXES, (axis, row) => {
			this.x[axis] = f32(this.shareOf, row)
			this.y[axis] = f32(this.shareOf, row + 3)
			this.joint[axis] = f32(this.shareOf, row + 6)
		})
		this.x.unit()
		this.y.add(this.x, -this.x.dot(this.y)).unit()
		this.z.cross(this.x, this.y)
		this.joint
			.add(this.x, -(joint[0] ?? 0))
			.add(this.y, -(joint[1] ?? 0))
			.add(this.z, -(joint[2] ?? 0))
		Array.forEach(AXES, (axis, row) => {
			matrix.set([this.x[axis], this.y[axis], this.z[axis], this.joint[axis]], start + row * 4)
		})
	}
}
