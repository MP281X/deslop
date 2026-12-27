// Where blades and bodies really meet when something happens, read from the drawn poses and not from the rules.
import {Array, Number, Option, pipe} from 'effect'

import type {Blade} from './ribbon.ts'

import type {Pose} from '#hero/pose.ts'
import type {Body, FoeView} from '#rules/body.ts'
import {between, clamp} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// How much bigger than a worker the enemy is.
const FOE = 1.676

function far(from: Vec3, to: Vec3) {
	return Math.hypot(from[0] - to[0], from[1] - to[1], from[2] - to[2])
}

export function bladeOf(pose: Pose) {
	return {from: pose.arms[0].hand, to: pose.tip} satisfies Blade
}

// How long a knight's blade and how tall he is, against the one these drawings were first sized for. A longer blade makes a bigger blow, but slower than it grows, because the one it hits stays as he is.
export function sizeOf(pose: Pose) {
	const leg = pose.legs[0]
	const back = pipe(
		pose.spine,
		Array.zip(Array.drop(pose.spine, 1)),
		Array.map(pair => far(pair[0][3], pair[1][3])),
		Number.sumAll
	)
	return {
		long: Math.sqrt(far(pose.arms[0].hand, pose.tip) / 0.75),
		tall: (far(leg.hip, leg.knee) + far(leg.knee, leg.ankle) + back) / 0.966
	}
}

// Where the blade is in the enemy: on its skin, at the blade's height.
export function onSkin(blade: Blade, foe: FoeView) {
	const nearest = Array.reduce(Array.range(4, 10), {at: blade.to, gap: Infinity}, (best, i) => {
		const at = between(blade.from, blade.to, i / 10)
		const gap = Math.hypot(at[0] - foe.at[0], at[2] - foe.at[2])
		return gap < best.gap ? {at, gap} : best
	})
	const share = Number.min(1, (0.26 * FOE) / (nearest.gap + 1e-6))
	return [
		foe.at[0] + (nearest.at[0] - foe.at[0]) * share,
		clamp(nearest.at[1], foe.at[1] + 0.45 * FOE, foe.at[1] + 1.15 * FOE),
		foe.at[2] + (nearest.at[2] - foe.at[2]) * share
	] satisfies Vec3
}

// Its guard stands in front of it, at the height of its chest.
export function beforeChest(body: Body, foe: FoeView) {
	const share = (0.52 * FOE) / Number.max(Math.hypot(body.x - foe.at[0], body.z - foe.at[2]), 1e-6)
	return [
		foe.at[0] + (body.x - foe.at[0]) * share,
		foe.at[1] + 0.66 * FOE,
		foe.at[2] + (body.z - foe.at[2]) * share
	] satisfies Vec3
}

// Blade on blade: the middle of the shortest way between them, never farther than 0.45 m from his own.
export function whereCrossed(blade: Blade, sickle: Blade) {
	const pairs = Array.flatMap(Array.range(3, 10), i => {
		const mine = between(blade.from, blade.to, i / 10)
		return Array.map(Array.range(0, 6), k => {
			const other = between(sickle.from, sickle.to, k / 6)
			return {gap: far(mine, other), mine, other}
		})
	})
	const nearest = Array.reduce(pairs, pairs[0], (best, pair) => (pair.gap < best.gap ? pair : best))
	return between(nearest.mine, nearest.other, Number.min(0.5, 0.45 / (nearest.gap + 1e-6)))
}

// The part of the steel that hit, and the way that very part went since `before`: a splash lies along it, not along the line between the two bodies.
export function contactOf(blade: Blade, before: Blade, near: Vec3) {
	const axis = [blade.to[0] - blade.from[0], blade.to[1] - blade.from[1], blade.to[2] - blade.from[2]] as const
	const share = Number.clamp(
		((near[0] - blade.from[0]) * axis[0] + (near[1] - blade.from[1]) * axis[1] + (near[2] - blade.from[2]) * axis[2]) /
			(axis[0] * axis[0] + axis[1] * axis[1] + axis[2] * axis[2]),
		{maximum: 1, minimum: 0.24}
	)
	const at = between(blade.from, blade.to, share)
	const was = between(before.from, before.to, share)
	const way = [at[0] - was[0], at[1] - was[1], at[2] - was[2]] as const
	return {at, way: far(at, was) > 0.003 ? Option.some(way) : Option.none<Vec3>()}
}
