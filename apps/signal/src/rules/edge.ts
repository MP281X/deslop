import {Array} from 'effect'

import {clamp} from './math.ts'
import type {Vec3} from './math.ts'

import type {Pose} from '#rules/pose.ts'

export function nearSword(pose: Pose, p: Vec3, r: number) {
	const x = pose.tip[0] - pose.hand[0]
	const y = pose.tip[1] - pose.hand[1]
	const z = pose.tip[2] - pose.hand[2]
	const u = p[0] - pose.hand[0]
	const v = p[1] - pose.hand[1]
	const w = p[2] - pose.hand[2]
	const t = clamp((x * u + y * v + z * w) / (x * x + y * y + z * z), 0.14, 1)
	return Math.hypot(u - x * t, v - y * t, w - z * t) < r
}
const HEIGHTS = Array.makeBy(15, i => 0.42 + i * 0.16)
export function reaches(p: Pose, at: Vec3, radius: number) {
	return Array.some(HEIGHTS, h => nearSword(p, [at[0], at[1] + h, at[2]], radius))
}
export function touches(p: Pose, point: Vec3) {
	return Array.some(
		[p.pelvis, p.chest, p.head],
		b => Math.hypot(b[0] - point[0], b[1] - point[1], b[2] - point[2]) < 0.43
	)
}
