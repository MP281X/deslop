// How long the knight's bones are, and how a limb of two of them bends.
import {Number, Option, Tuple} from 'effect'

import {across, add, cross, dot, long, scale, sub, unit} from './frames.ts'
import type {Arm, Frame} from './pose.ts'

import {clamp} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

export const ARM = [0.345, 0.31] as const
export const LEG = [0.48, 0.48] as const
export const BLADE = 1.1
// From the ankle down to the ground, back to the edge of the heel and ahead to the edge of the toes.
export const BOOT = {heel: 0.125, high: 0.125, toe: 0.18}

// The middle joint of a limb between two points. `pole` is where it bends to.
export function jointOf(from: Vec3, to: Vec3, pole: Vec3, bones: readonly [number, number]) {
	const way = sub(to, from)
	const far = Number.max(0.00001, long(way))
	const axis = scale(way, 1 / far)
	const reach = bones[0] + bones[1]
	const bent = clamp((far * far + bones[0] * bones[0] - bones[1] * bones[1]) / (2 * far), 0.006, bones[0] - 0.0006)
	const along = far > reach ? (far * bones[0]) / reach : bent
	return add(
		add(from, axis, along),
		unit(across(pole, axis)),
		Math.sqrt(Number.max(0.00004, bones[0] * bones[0] - bent * bent))
	)
}

// Carries the plane a limb was bent in over to its new axis, turning at most so far: near full reach a measured pole can change sides from one step to the next.
export function turnPlane(want: Vec3, axis: Vec3, was: Option.Option<Vec3>, most: number) {
	const wanted = unit(across(want, axis))
	return Option.match(was, {
		onNone: () => wanted,
		onSome: before => {
			const old = unit(across(before, axis))
			const side = cross(axis, old)
			const angle = Math.atan2(dot(cross(old, wanted), axis), dot(old, wanted))
			if (Math.abs(angle) < most) return wanted
			const turn = most * Math.sign(angle)
			return add(scale(old, Math.cos(turn)), side, Math.sin(turn))
		}
	})
}

// The handle as each fist holds it: the first axis to the knuckles, the second away from the tip.
export function gripsOf(arms: readonly [Arm, Arm], tip: Vec3, edge: number) {
	const right = arms[0]
	const y = unit(sub(right.hand, tip))
	const flat = unit(across(sub(right.hand, right.elbow), y))
	const x = add(scale(flat, Math.cos(edge)), cross(flat, y), -Math.sin(edge))
	const left = unit(across(sub(arms[1].hand, arms[1].elbow), y))
	return Tuple.make<[Frame, Frame]>([x, y, cross(x, y), right.hand], [left, y, cross(left, y), arms[1].hand])
}
