// The hard skin of the reaper while it is cut: every plate carries its own piece of the one painted study of him.
import {Array, Number, pipe} from 'effect'

import {Garment} from './garment.ts'
import type {Uv} from './garment.ts'
import {TAU, Z, cross, minus, plus, unit} from './vectors.ts'

import {forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// What a plate is made of, as the shader paints it.
export const HIDE = 24
export const PALE = 25
export const KNUCKLE = 26
export const PEN = 29
export const FLARE = 30
export const SLIT = 31
export const RIM = 32
export const EDGE = 33

export type PlateOptions = {readonly light?: number; readonly tile?: number}
// How high, how wide and deep, and where its middle lies.
export type Rib =
	| readonly [y: number, wide: number, deep: number]
	| readonly [y: number, wide: number, deep: number, x: number]
	| readonly [y: number, wide: number, deep: number, x: number, z: number]

// Lengths in his drawing, about a hundred to a limb; the study is 466 by 724 pixels.
export class Shell {
	readonly garment = new Garment()

	patch(bone: number, points: readonly Vec3[], study: readonly Uv[], options: PlateOptions = {}) {
		this.garment.poly(bone, points, {
			light: options.light ?? 1,
			tile: options.tile ?? HIDE,
			uv: Array.map(study, pixel => [pixel[0] / 466, 1 - pixel[1] / 724] satisfies Uv)
		})
	}

	// A drawn line that tapers off.
	stroke(bone: number, ends: readonly [Vec3, Vec3], wide: number) {
		const aside = unit(cross(Z, unit(minus(ends[1], ends[0]))))
		this.patch(
			bone,
			[plus(ends[0], aside, wide), plus(ends[0], aside, -wide), ends[1]],
			[
				[240, 304],
				[235, 299],
				[241, 299]
			],
			{tile: PEN}
		)
	}

	rod(
		bone: number,
		ends: readonly [Vec3, Vec3],
		wide: number,
		options: {readonly tile?: number; readonly top?: number} = {}
	) {
		this.garment.bar(bone, ends, [wide, wide], {axis: Z, tile: options.tile ?? PEN, top: options.top ?? 1})
	}

	// Each cross section takes its own cut through the study, and the ribs turn round the bone, so it is thick from every side.
	loft(
		bone: number,
		ribs: Array.NonEmptyReadonlyArray<Rib>,
		cut: readonly [x: number, y: number, toX: number, toY: number],
		options: {readonly light?: number; readonly sides?: number; readonly wide: number}
	) {
		const sides = options.sides ?? 7
		const light = options.light ?? 1
		const dx = cut[3] - cut[1]
		const dy = cut[0] - cut[2]
		const long = Math.hypot(dx, dy)
		const low = Array.headNonEmpty(ribs)[0]
		const tall = Array.lastNonEmpty(ribs)[0] - low
		const profiles = Array.map(ribs, rib => {
			const share = (rib[0] - low) / tall
			return Array.makeBy(sides, i => {
				const angle = ((i + 0.5) * TAU) / sides
				const sin = Math.sin(angle)
				return {
					at: [(rib[3] ?? 0) + rib[1] * sin, rib[0], (rib[4] ?? 0) + rib[2] * Math.cos(angle)] satisfies Vec3,
					uv: [
						cut[0] + (cut[2] - cut[0]) * share + (options.wide * sin * dx) / long,
						cut[1] + (cut[3] - cut[1]) * share + (options.wide * sin * dy) / long
					] satisfies Uv
				}
			})
		})
		const close = (corners: readonly {readonly at: Vec3; readonly uv: Uv}[], shade: number) => {
			this.patch(
				bone,
				Array.map(corners, corner => corner.at),
				Array.map(corners, corner => corner.uv),
				{light: shade}
			)
		}
		pipe(
			profiles,
			Array.zip(Array.drop(profiles, 1)),
			Array.forEach(pair => {
				forRange(0, sides, i => {
					const next = Number.increment(i) % sides
					close(
						Array.getSomes([
							Array.get(pair[0], i),
							Array.get(pair[0], next),
							Array.get(pair[1], next),
							Array.get(pair[1], i)
						]),
						light
					)
				})
			})
		)
		close(Array.reverse(Array.headNonEmpty(profiles)), light * 0.843)
		close(Array.lastNonEmpty(profiles), light * 0.843)
	}
}
