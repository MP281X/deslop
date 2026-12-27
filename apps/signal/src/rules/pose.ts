import {Schema} from 'effect'

import type {Vec3} from '#rules/math.ts'

const Step = Schema.Literals(['land', 'slam', 'start', 'step'])
export type Footfall = {readonly at: Vec3; readonly kind: typeof Step.Type; readonly power: number}
export type Pose = {
	readonly chest: Vec3
	readonly hand: Vec3
	readonly head: Vec3
	readonly pelvis: Vec3
	readonly tip: Vec3
}
