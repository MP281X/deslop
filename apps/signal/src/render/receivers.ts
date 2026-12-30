import {Array} from 'effect'

import {f32} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// The light shader sweeps each caster down the entire sun ray against this
// enlarged cone, including a world-space box around its apex. A cached map
// can serve ANY eye cone contained in it, not just small yaw deltas.
export const TURN_PAD = 0.18
export const TRAVEL_PAD = 2

export class Receivers {
	private readonly cone = new Float32Array(16)
	private eye: Vec3 = [0, 0, 0]
	private whole = true
	remember(eye: Vec3, view: Float32Array, options: {readonly whole: boolean}) {
		this.whole = options.whole
		this.eye = eye
		this.cone.set(view)
	}
	covers(eye: Vec3, view: Float32Array, inverse: Float32Array, sink: number) {
		if (this.whole) return true
		if (
			Math.abs(eye[0] - this.eye[0]) > TRAVEL_PAD ||
			Math.abs(eye[1] - this.eye[1]) > TRAVEL_PAD ||
			Math.abs(eye[2] - this.eye[2]) > TRAVEL_PAD
		) {
			return false
		}
		// invVP stores right and up scaled by the two half-field tangents.
		// Test the four generators of the new cone, before translation.
		const m = this.cone
		return Array.every([-1, 1], x =>
			Array.every([-1, 1], y => {
				function ray(i: number) {
					return f32(view, 4 * i + 3) + x * f32(inverse, i) + (y + sink) * f32(inverse, i + 4)
				}
				const a = ray(0)
				const b = ray(1)
				const c = ray(2)
				function project(i: number) {
					return a * f32(m, i) + b * f32(m, i + 4) + c * f32(m, i + 8)
				}
				const w = project(3) * (1 + TURN_PAD - 0.0001)
				return Math.abs(project(0)) <= w && Math.abs(project(1)) <= w
			})
		)
	}
}
