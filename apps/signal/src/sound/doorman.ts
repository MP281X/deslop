// What the Doorman sounds like: two leaves of old wood on iron hinges, as heavy as he is, and the street that breaks under
// them.
import {Number, Schema} from 'effect'

import {TAU, fragments, hum, jit, makeSvf, ringing, thump, wave} from './tone.ts'
import type {Bars} from './tone.ts'

import {clamp} from '#rules/math.ts'

// Thick boards ring low and short.
const BOARDS: Bars = [
	[1, 0.9, 0.07],
	[1.71, 0.6, 0.05],
	[2.83, 0.4, 0.03],
	[4.4, 0.22, 0.016]
]

export type DoormanSound = typeof DoormanSound.Type
export const DoormanSound = Schema.Literals([
	'door_broken',
	'door_crack',
	'door_die',
	'door_lift',
	'door_step',
	'door_swing',
	'door_turn',
	'land_wood',
	'land_wood_full',
	'land_wood_heavy'
])

// Weight 0 is light, 1 heavy, 2 fully loaded.
function wood(variant: number, weight: number) {
	return wave(0.2 + weight * 0.1, 0.68 + weight * 0.08, 7101 + weight * 40 + variant * 997, r => {
		const f = (232 - weight * 34) * jit(r, 0.06)
		const bite = makeSvf(1350 - weight * 180, 1.1)
		const low = thump(52, 90, 0.022)
		const chips = fragments(r, 4 + weight * 7, 0.015, 0.1 + weight * 0.06, [900, 2900], 0.004)
		return t =>
			ringing(t, f, BOARDS) +
			bite.bp(r()) * Math.exp(-t / (0.014 + weight * 0.008)) * 1.6 +
			low(t) * Math.exp(-t / (0.05 + weight * 0.03)) * 0.7 +
			chips(t) * 0.35
	})
}

// A hinge that sticks and gives, faster and higher as it opens.
function creak(r: () => number, f: number) {
	const body = makeSvf(f * 3.1, 3)
	return (t: number, u: number) => {
		const beat = (t * f * (0.55 + 0.6 * u)) % 1
		return body.bp((beat < 0.12 ? 1 : 0) * (0.7 + 0.3 * r())) * 1.8
	}
}

export const DOORMAN_SOUNDS: Record<DoormanSound, (variant: number) => Float32Array<ArrayBuffer>> = {
	door_broken: v =>
		wave(0.55, 0.78, 7201 + v * 997, r => {
			const f = 176 * jit(r, 0.05)
			const split = makeSvf(1500, 1.2)
			const low = thump(42, 80, 0.03)
			const hinge = creak(r, 62)
			return (t, u) =>
				ringing(t, f, BOARDS) +
				ringing(t - 0.12, f * 0.84, BOARDS) * 0.8 +
				split.bp(r()) * (Math.exp(-t / 0.02) + hum(t - 0.12, 0.002, 0.04)) * 1.4 +
				hinge(t, u) * hum(t - 0.16, 0.03, 0.14) * 0.5 +
				low(t) * Math.exp(-t / 0.12) * 0.7
		}),
	// It lands flat: a deep blow, the paving splits, and the pieces fall.
	door_crack: v =>
		wave(0.95, 0.88, 7241 + v * 997, r => {
			const f = 121 * jit(r, 0.05)
			const deep = thump(31, 96, 0.045)
			const split = makeSvf(980, 1.1)
			const dust = makeSvf(420, 0.8)
			const stones = fragments(r, 34, 0.05, 0.75, [380, 2300], 0.007)
			return t =>
				deep(t) * Math.exp(-t / 0.2) * 1.5 +
				ringing(t, f, BOARDS) * 1.1 +
				split.bp(r()) * (Math.exp(-t / 0.035) + hum(t - 0.045, 0.002, 0.06) * 0.9) * 1.7 +
				dust.bp(r()) * hum(t - 0.03, 0.03, 0.22) * 0.9 +
				stones(t) * 0.5 * Math.exp(-t / 0.45)
		}),
	door_die: v =>
		wave(1.2, 0.86, 7281 + v * 997, r => {
			const hinge = creak(r, 44)
			const deep = thump(30, 60, 0.06)
			const f = 108 * jit(r, 0.04)
			return (t, u) =>
				hinge(t, 1 - u) * Number.max(0, Math.sin(Math.PI * clamp(t / 0.6))) * 0.9 +
				(t > 0.52 ? deep(t - 0.52) * Math.exp(-(t - 0.52) / 0.22) * 1.3 : 0) +
				ringing(t - 0.52, f, BOARDS)
		}),
	// Over his head: the hinges tell of it before it falls.
	door_lift: v =>
		wave(0.9, 0.58, 7321 + v * 997, r => {
			const hinge = creak(r, 58 * jit(r, 0.05))
			const air = makeSvf(300, 0.9)
			return (t, u) =>
				hinge(t, u) * Math.sin(Math.PI * clamp(u * 1.15)) ** 0.7 +
				air.bpDyn(r(), 220 + 500 * u * u, 0.9) * u * u * (u > 0.96 ? (1 - u) * 25 : 1) * 1.4
		}),
	door_step: v =>
		wave(0.24, 0.72, 7361 + v * 997, r => {
			const low = thump(38, 70, 0.025)
			const sole = makeSvf(620 * jit(r, 0.08), 1)
			return t => low(t) * Math.exp(-t / 0.07) * 1.3 + sole.bp(r()) * Math.exp(-t / 0.03) * 1.1
		}),
	door_swing: v =>
		wave(0.42, 0.7, 7401 + v * 997, r => {
			const low = makeSvf(260, 1)
			const flap = makeSvf(700, 1.2)
			const by = jit(r, 0.06)
			return (t, u) => {
				const swell = Number.max(0, Math.sin(Math.PI * u ** 0.75)) ** 1.4
				const noise = r()
				return (
					(low.bpDyn(noise, (170 + 330 * swell) * by, 1) * 2 +
						flap.bpDyn(noise, (420 + 620 * swell) * by, 1.2) * (0.6 + 0.4 * Math.sin(TAU * 23 * t)) * 0.7) *
					swell
				)
			}
		}),
	// The light in his lock bursts: a tear, and something large that turns behind it.
	door_turn: v =>
		wave(0.8, 0.9, 7441 + v * 997, r => {
			const tear = makeSvf(2300, 1)
			const deep = thump(48, 180, 0.09)
			const bolt = 640 * jit(r, 0.03)
			return (t, u) =>
				tear.bpDyn(r(), 3200 - 2100 * u, 1) *
					(0.4 + 0.6 * Math.abs(Math.sin(TAU * 31 * t))) *
					(Math.exp(-t / 0.05) + hum(t, 0.02, 0.2) * 0.5) *
					1.6 +
				deep(t) * Math.exp(-t / 0.24) * 1.1 +
				ringing(t - 0.07, bolt) * 0.7 +
				ringing(t - 0.19, bolt * 0.79) * 0.8
		}),
	land_wood: v => wood(v, 0),
	land_wood_full: v => wood(v, 2),
	land_wood_heavy: v => wood(v, 1)
}
