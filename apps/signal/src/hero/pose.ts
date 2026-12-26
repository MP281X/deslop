// A knight's joints after a step, in the world: what the skin and the cloak follow, and what blades, strokes and sounds are traced from.
import {Schema} from 'effect'

import type {Vec3} from '#rules/math.ts'

export type Mode = typeof Mode.Type
export const Mode = Schema.Literals([
	'air',
	'charge',
	'dodge',
	'heavy',
	'hurt',
	'ko',
	'land',
	'light',
	'parry',
	'ready',
	'rest',
	'rise',
	'run',
	'stop',
	'walk'
])

// To the left, up and ahead of a bone, then where it is.
export type Frame = readonly [Vec3, Vec3, Vec3, Vec3]

export type Arm = {readonly elbow: Vec3; readonly hand: Vec3; readonly root: Vec3}

export type Leg = {
	readonly ankle: Vec3
	readonly boot: Frame
	readonly hip: Vec3
	// The boot stands on the ground.
	readonly isPlanted: boolean
	readonly knee: Vec3
}

export type Pose = {
	// The right one first: it leads on the handle.
	readonly arms: readonly [Arm, Arm]
	readonly chest: Frame
	// How far the ink has left the armour, from 0 to 1.
	readonly empty: number
	// The sword in the right fist, and the left fist on the handle.
	readonly grips: readonly [Frame, Frame]
	readonly head: Frame
	readonly isFighting: boolean
	readonly legs: readonly [Leg, Leg]
	readonly mode: Mode
	readonly pelvis: Frame
	// Seconds into this move.
	readonly since: number
	// From the pelvis up to the neck.
	readonly spine: readonly Frame[]
	// Seconds of the figure's own time.
	readonly time: number
	readonly tip: Vec3
	// How much the left hand holds the handle too, from 0 to 1.
	readonly two: number
	readonly velocity: Vec3
	readonly yaw: number
}

// A boot that lands, the start of a run, both boots after a jump, or a blade that meets the floor.
export type FootfallKind = typeof FootfallKind.Type
export const FootfallKind = Schema.Literals(['land', 'slam', 'start', 'step'])

// What a step of the figure gives the brush and the sound.
export type Footfall = {readonly at: Vec3; readonly kind: FootfallKind; readonly power: number}
