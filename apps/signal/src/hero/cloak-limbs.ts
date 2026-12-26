// The body as the cloak feels it: which limbs push it, how thick they are and on which side of them it hangs.
import {Array, Number, Schema} from 'effect'

import {add} from './frames.ts'
import {BOOT} from './limbs.ts'
import type {Pose} from './pose.ts'
import {Limb, STEP} from './weave.ts'
import type {Bone} from './weave.ts'

import {lerp, soft} from '#rules/math.ts'

// What stays clear of the cloth around each limb.
const GAP = 0.022
const RADII = {blade: 0.055, fore: 0.115, heel: 0.095, shin: 0.112, skull: 0.12, thigh: 0.105, torso: 0.15, upper: 0.1}
// The torso, the skull, then of each leg the thigh, the shin and the boot: with nobody inside only the stone of the boots and shins still holds the cloth up.
const HOLLOW = [0.3, 0.7, 0.3, 1, 1, 0.3, 1, 1, 0.3, 0.3, 0.3, 0.3]

type Side = typeof Side.Type
const Side = Schema.Literals(['blade', 'leaps', 'left', 'right'])

function trunkOf(pose: Pose) {
	const neck = pose.spine[4] ?? pose.chest
	return [
		{back: 1, deep: 0.5, from: pose.pelvis[3], left: 0, radius: RADII.torso + GAP, to: neck[3], up: 0.35, wide: 1.45},
		{
			back: 1,
			deep: 0.6,
			from: pose.chest[3],
			left: 0,
			radius: RADII.skull + 0.03,
			to: add(pose.head[3], pose.head[1], RADII.skull * 1.8),
			up: 0.1,
			wide: 1.5
		}
	] satisfies readonly Bone[]
}

export class Limbs {
	// On which side of a limb the cloth is: it goes over in its own time, or it would jump through.
	private readonly sides: Record<Side, number> = {blade: 0, leaps: 0, left: 0, right: 0}

	private turn(side: Side, to: number, share: number) {
		this.sides[side] += (to - this.sides[side]) * share
		return this.sides[side]
	}

	// In a jump the arm and the knee that swing forward leave the cloth behind.
	private legs(pose: Pose) {
		const shared = {back: 1, left: 0, wide: 1.1}
		const up = lerp(0.75, -0.25, this.sides.leaps)
		return Array.flatMap(pose.legs, leg => {
			const sole = add(leg.boot[3], leg.boot[1], -BOOT.high * 0.45)
			return [
				{...shared, deep: 0.42, from: leg.hip, radius: RADII.thigh + GAP, to: leg.knee, up},
				{...shared, deep: 0.42, from: leg.knee, radius: RADII.shin + GAP, to: leg.ankle, up},
				{
					...shared,
					deep: 0.36,
					from: add(sole, leg.boot[2], BOOT.toe * 0.85),
					radius: RADII.heel,
					to: add(sole, leg.boot[2], -BOOT.heel),
					up: 0.75
				}
			] satisfies readonly Bone[]
		})
	}

	// An arm over the shoulder has the cloth below it, a hanging one behind it.
	private arms(pose: Pose, duel: number, share: number) {
		return Array.flatMap(pose.arms, (arm, index) => {
			const sign = index === 1 ? 1 : -1
			const high = arm.hand[1] - pose.chest[3][1] + 0.35 * duel
			const side = index > 0 ? 'left' : 'right'
			const raised = this.turn(side, soft(high, 0.05, 0.35), share)
			const both = {
				back: lerp(0.75, 0.5, raised),
				deep: 0.32,
				left: -sign * lerp(0.55, 0.4, raised),
				up: lerp(lerp(0.8 - 0.5 * duel, -1, raised), -0.5, this.sides.leaps)
			}
			return [
				{...both, from: arm.root, radius: RADII.upper + GAP, to: arm.elbow, wide: 1.2},
				{...both, from: arm.elbow, radius: RADII.fore + GAP, to: arm.hand, wide: 1.15}
			] satisfies readonly Bone[]
		})
	}

	private sword(pose: Pose, duel: number, share: number) {
		const from = pose.arms[0].hand
		const raised = this.turn('blade', soft(Number.max(from[1], pose.tip[1]) - pose.chest[3][1], 0, 0.3), share)
		return {
			back: lerp(0.8, -0.1, raised),
			deep: 0.3,
			from,
			left: lerp(lerp(0.4, 0.6, duel), 0.35, raised),
			radius: RADII.blade + GAP,
			to: pose.tip,
			up: lerp(0.8 - 0.8 * duel, -1, raised),
			wide: 1
		} satisfies Bone
	}

	// `duel` is how much they stand on guard. The first time everything is on its side at once.
	step(pose: Pose, duel: number, options: {readonly isFirst: boolean}) {
		const share = options.isFirst ? 1 : 1 - Math.exp(-STEP * 14)
		this.turn('leaps', pose.mode === 'air' ? 1 : 0, share)
		return [
			...Array.map(
				[...trunkOf(pose), ...this.legs(pose), ...this.arms(pose, duel, share)],
				(bone, index) => new Limb({...bone, radius: bone.radius * lerp(1, HOLLOW[index] ?? 1, pose.empty)}, pose.yaw)
			),
			new Limb(this.sword(pose, duel, share), pose.yaw)
		]
	}
}
