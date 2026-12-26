// What the place says about a spot: its floor, and the same light the stones get.
import {Array, Function, Match, Number, Option, Schema} from 'effect'

import {DataTexture, Vector4} from 'three'

import type {Ground} from '#rules/ground.ts'
import {clamp} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import type {Drawing, Uniforms} from '#stage/drawing.ts'

export type Surface = typeof Surface.Type
export const Surface = Schema.Literals(['soot', 'stone', 'water', 'wood'])

// Where no floor is, things fall for ever.
export const NOWHERE = -999
// The colour a floor lends to what flies up from it.
export const FLOOR: Vec3 = [0.4, 0.28, 0.42]

export type Spot = {readonly hasFloor: boolean; readonly surface: Surface; readonly y: number}

export function spotAt(ground: Ground, hand: Drawing['hand'], at: Vec3) {
	const floor = ground.under(at[0], at[1] + 0.27, at[2])
	return Option.match(floor.kind, {
		onNone: () => ({hasFloor: false, surface: 'stone', y: NOWHERE}) satisfies Spot,
		onSome: kind =>
			({
				hasFloor: true,
				surface: Match.value(kind).pipe(
					Match.when('forge', Function.constant('soot' as const)),
					Match.when('water', Function.constant('water' as const)),
					Match.orElse(() => (hand === 'harbour' ? ('wood' as const) : ('stone' as const)))
				),
				y: floor.level + (kind === 'steps' ? 0.19 : 0.065)
			}) satisfies Spot
	})
}

export type Shine = {
	readonly colour: Vec3
	readonly shade: Vec3
	// Towards the light, one long.
	readonly way: Vec3
}

function vectorOf(uniforms: Uniforms, name: string) {
	const value: unknown = uniforms[name]?.value
	return value instanceof Vector4 ? value : new Vector4()
}

function byteAt(map: DataTexture, at: number) {
	return (map.image.data?.[at] ?? 0) / 255
}

// Sun, sky and fire come from the world's baked probes, the side from its nearest lamp.
export function shineAt(uniforms: Uniforms, x: number, z: number) {
	const map: unknown = uniforms['uProbe']?.value
	const frame = vectorOf(uniforms, 'uProbeAt')
	const probe = {fire: 0, sky: 0.4, sun: 0.25}
	if (map instanceof DataTexture) {
		const at =
			(Number.min(Number.decrement(map.image.width), Math.floor(map.image.width * clamp((x - frame.x) * frame.z))) +
				Number.min(Number.decrement(map.image.height), Math.floor(map.image.height * clamp((z - frame.y) * frame.w))) *
					map.image.width) *
			4
		probe.sun = byteAt(map, at)
		probe.sky = byteAt(map, Number.increment(at))
		probe.fire = byteAt(map, at + 2) ** 2
	}
	const lamps: unknown = uniforms['uLamp']?.value
	const near = {weight: 0, x: 0.5015, z: -0.6219}
	if (Array.isArray(lamps)) {
		for (const lamp of Array.filter(lamps, one => one instanceof Vector4)) {
			const dx = lamp.x - x
			const dz = lamp.z - z
			const far = Number.max(Math.hypot(dx, dz), 1e-6)
			const weight = lamp.w / (0.01 + far)
			if (weight > near.weight) {
				near.weight = weight
				near.x = dx / far
				near.z = dz / far
			}
		}
	}
	return {
		colour: [
			0.38 + 0.44 * probe.sun + 0.34 * probe.sky + 0.85 * probe.fire,
			0.31 + 0.35 * probe.sun + 0.38 * probe.sky + 0.29 * probe.fire,
			0.44 + 0.25 * probe.sun + 0.38 * probe.sky + 0.057 * probe.fire
		],
		shade: [0.31 + 0.25 * probe.fire, 0.21 + 0.068 * probe.fire, 0.365],
		way: [near.x, 0.61, near.z]
	} satisfies Shine
}
