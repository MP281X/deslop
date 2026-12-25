// From a stance to bones: hips, chest, neck and head turned one within the other, and the limbs bent to reach hands and feet.
import {Array, Number, Schema} from 'effect'

import type {Stance} from './score.ts'

import {across, add, clamp, cross, dot, len, lerp, mix, mul, sub, unit} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {facing, placeBy, tilted, turnBy, within} from '#shape/pile.ts'
import type {Frame} from '#shape/pile.ts'

const HERE: Vec3 = [0, 0, 0]

export const LEG = 0.385

export type Side = typeof Side.Type
export const Side = Schema.Literals(['L', 'R'])
export type Limb = readonly [Vec3, Vec3, Vec3]
export type Sided<A> = {readonly L: A; readonly R: A}
export type Trunk = {readonly chest: Frame; readonly head: Frame; readonly hips: Frame}
// How a blow and a landing go through him.
export type Jolt = {readonly drop: number; readonly kick: number}

export function wayOf(side: Side) {
	return side === 'L' ? 1 : -1
}

// About y first, then x, then z.
export function turned(at: Vec3, y: number, x: number, z: number): Frame {
	return within(within(facing(at, y), tilted(HERE, x, 0, 0)), tilted(HERE, 0, 0, z))
}

export function toward(frame: Frame, v: Vec3) {
	return unit(turnBy(frame, v))
}

export function moved(frame: Frame, by: number): Frame {
	return {...frame, at: [frame.at[0], frame.at[1] + by, frame.at[2]]}
}

// z the way it points, y as near to `up` as it can.
export function pointing(at: Vec3, z: Vec3, up: Vec3): Frame {
	const x = unit(cross(up, z))
	return {at, x, y: cross(z, x), z}
}

// y the way it points, z as near to `front` as it can.
export function standing(at: Vec3, y: Vec3, front: Vec3): Frame {
	const x = unit(cross(y, front))
	return {at, x, y, z: cross(x, y)}
}

export function trunk(p: Stance, root: Frame, high: number, jolt: Jolt): Trunk {
	const hips = within(
		within(root, turned([p.hx, high, p.hz], 0, p.S, 0)),
		turned(HERE, p.hY, p.hP - jolt.kick * 0.4 - jolt.drop * 0.9, p.hR)
	)
	const chest = within(hips, turned([0, 0.33, 0], p.cY, p.cP - jolt.drop * 1.1, p.cR))
	const neck = within(chest, turned([0, 0.262, 0.012], p.nY, p.nP - jolt.kick * 0.5 + jolt.drop * 1.2, p.nR))
	return {chest, head: within(neck, facing([0, 0.188, 0.022], 0)), hips}
}

export function hipOf(hips: Frame, side: Side) {
	return placeBy(hips, [wayOf(side) * 0.084, -0.03, 0])
}

export function reach(a: Vec3, to: Vec3, first: number, second: number, pole: Vec3): Limb {
	const way = sub(to, a)
	const l = clamp(len(way), 0.1, (first + second) * 0.997)
	const d = unit(way)
	const p = unit(across(pole, d))
	const c = clamp((first * first + l * l - second * second) / (2 * first * l), -1, 1)
	return [a, add(add(a, d, c * first), p, Math.sqrt(1 - c * c) * first), add(a, d, l)]
}

export function legTo(p: Stance, hips: Frame, side: Side, foot: Vec3) {
	return reach(hipOf(hips, side), foot, LEG, LEG, toward(hips, [wayOf(side) * (0.2 + p.kn * 1.6), 0.05, 1]))
}

export function shinOf(hips: Frame, leg: Limb): Frame {
	const y = unit(sub(leg[1], leg[2]))
	const flat = across(hips.z, y)
	const ahead = len(flat) < 0.35 ? add(flat, across(mul(hips.y, -1), y)) : flat
	const bent = across(sub(leg[1], mix(leg[0], leg[2], 0.5)), y)
	const z = unit(across(mix(unit(ahead), unit(bent), dot(bent, bent) > 0 ? 0.5 : 0), y))
	return {at: leg[1], x: unit(cross(y, z)), y, z}
}

export function bootOf(flat: Frame, shin: Frame, at: Vec3, tuck: number): Frame {
	const t = clamp(tuck)
	const z = unit(mix(flat.z, shin.z, t))
	const x = unit(cross(mix(flat.y, shin.y, t), z))
	return {at, x, y: cross(z, x), z}
}

// The side an elbow turns to.
export function foreOf(chest: Frame, arm: Limb): Frame {
	const y = unit(sub(arm[1], arm[2]))
	const hinge = cross(sub(arm[1], arm[0]), sub(arm[2], arm[1]))
	const out = dot(hinge, chest.x) < 0 ? mul(hinge, -1) : hinge
	const x = unit(across(len(hinge) < 1e-6 ? chest.x : unit(out), y))
	return {at: arm[1], x, y, z: cross(x, y)}
}

// How far he would be in the ground; a foot that stands does not count.
export function sunk(p: Stance, t: Trunk, feet: Sided<Vec3>, on: readonly [boolean, boolean], ground: number) {
	const chest = placeBy(t.chest, [0, 0.05, 0])[1] - lerp(0.17, 0.2, clamp(p.tuck))
	const pelvis = placeBy(t.hips, [0, -0.03, 0])[1] - 0.13
	function shoulder(side: Side) {
		return placeBy(t.chest, [wayOf(side) * 0.198, 0.16, 0])[1] - 0.1
	}
	return Number.max(
		0,
		ground -
			Array.reduce(
				[
					chest,
					pelvis,
					shoulder('L'),
					shoulder('R'),
					on[0] ? Infinity : feet.L[1] - 0.088,
					on[1] ? Infinity : feet.R[1] - 0.088
				],
				t.head.at[1] - 0.24,
				(low, part) => Number.min(low, part)
			)
	)
}
