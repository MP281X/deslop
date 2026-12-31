// What the Alpine Stalker sounds like: claws and a fan of dark bone, dry and hollow, over fur that swallows the rest.
import {Array, Number, Schema} from 'effect'

import {TAU, flare, fragments, glint, hum, jit, makeSvf, ringing, rise, scratch, thump, wave} from './tone.ts'
import type {Bars} from './tone.ts'

import {smaller} from '#rules/math.ts'

// Bone is hollow and does not ring on.
const BONE: Bars = [
	[1, 0.8, 0.017],
	[2.13, 0.55, 0.011],
	[3.47, 0.3, 0.006]
]
// Two taps close together, never the even pair of the Sentinel.
const TAPS = [
	{at: 0, by: 1},
	{at: 0.085, by: 1.18}
] as const
// The three strikes of the claw before he crosses; the last one turns red.
const STRIKES = [
	{at: 0, by: 1},
	{at: 0.15, by: 0.9},
	{at: 0.3, by: 0.78}
] as const

export type StalkerSound = typeof StalkerSound.Type
export const StalkerSound = Schema.Literals([
	'land_fur',
	'land_fur_full',
	'land_fur_heavy',
	'stalker_bound',
	'stalker_broadside',
	'stalker_broken',
	'stalker_close',
	'stalker_crossing',
	'stalker_die',
	'stalker_land',
	'stalker_nail',
	'stalker_spring',
	'stalker_step',
	'stalker_swing'
])

type Knock = {readonly at: number; readonly by: number}

// Bone that meets stone or bone, one after the other.
function knocks(r: () => number, f: number, all: readonly Knock[]) {
	const dry = makeSvf(f * 2.4, 1.6)
	return (t: number) => {
		const noise = dry.bp(r())
		return Number.sumAll(
			Array.map(all, one => {
				const x = t - one.at
				return x < 0 ? 0 : ringing(x, f * one.by, BONE) + noise * Math.exp(-x / 0.005) * 1.1
			})
		)
	}
}

// The spines of the fan, one after another between two moments, from one pitch to another.
function fan(r: () => number, count: number, when: readonly [number, number], f: number, by: number) {
	return knocks(
		r,
		f,
		Array.makeBy(count, nth => ({
			at: when[0] + ((when[1] - when[0]) * nth) / count + Math.abs(r()) * 0.008,
			by: by ** (nth / count)
		}))
	)
}

// Weight 0 is light, 1 heavy, 2 fully loaded.
function fur(variant: number, weight: number) {
	return wave(0.17 + weight * 0.09, 0.67 + weight * 0.08, 9101 + weight * 40 + variant * 997, r => {
		const coat = makeSvf((780 - weight * 90) * jit(r, 0.07), 1)
		const hair = makeSvf(1900, 0.9)
		const f = (820 - weight * 110) * jit(r, 0.06)
		const cracks = fragments(r, 3 + weight * 6, 0.008, 0.06 + weight * 0.07, [1200, 2900], 0.005)
		const low = thump(56, 100, 0.02)
		return t =>
			coat.bp(r()) * Math.exp(-t / (0.034 + weight * 0.024)) * 1.9 +
			hair.bp(r()) * hum(t, 0.002, 0.024 + weight * 0.014) * 0.7 +
			ringing(t - 0.004, f, BONE) * (0.45 + weight * 0.3) +
			cracks(t) * 0.4 +
			low(t) * Math.exp(-t / (0.045 + weight * 0.03)) * 0.8
	})
}

export const STALKER_SOUNDS: Record<StalkerSound, (variant: number) => Float32Array<ArrayBuffer>> = {
	land_fur: v => fur(v, 0),
	land_fur_full: v => fur(v, 2),
	land_fur_heavy: v => fur(v, 1),
	// Snow pressed together under him: it creaks, grain by grain, tighter and lower, and then holds its breath.
	stalker_bound: v =>
		wave(0.675, 0.58, 9301 + v * 997, r => {
			const snow = makeSvf(1500, 2.2)
			const pack = makeSvf(520, 1.4)
			const by = jit(r, 0.05)
			const grains = fragments(r, 34, 0.03, 0.56, [900, 2300], 0.004)
			return t => {
				const press = rise(t, 0, 0.56)
				const holds = 1 - rise(t, 0.54, 0.6)
				const noise = r()
				const creak = Math.abs(Math.sin(TAU * (34 - 15 * press) * t)) ** 3
				return (
					glint(t) * 0.75 +
					(snow.bpDyn(noise, (1900 - 1000 * press) * by, 2.2) * (0.2 + creak) + pack.bp(noise) * 0.5 * press) *
						(0.35 + 0.8 * press) *
						holds *
						smaller(1, t / 0.015) +
					grains(t) * 0.35 * holds
				)
			}
		}),
	// The fan claps shut spine by spine, then the fur stands up.
	stalker_broadside: v =>
		wave(0.65, 0.6, 9341 + v * 997, r => {
			const shuts = fan(r, 7, [0, 0.2], 980 * jit(r, 0.05), 0.5)
			const hair = makeSvf(1200, 1.1)
			const by = jit(r, 0.05)
			return t => {
				const lifts = rise(t, 0.18, 0.65)
				return (
					flare(t) * 0.8 +
					shuts(t) * 0.6 +
					hair.bpDyn(r(), (700 + 1500 * lifts) * by, 1.1) * lifts ** 1.5 * (0.7 + 0.3 * Math.sin(TAU * 27 * t)) * 1.3
				)
			}
		}),
	stalker_broken: v =>
		wave(0.48, 0.76, 9381 + v * 997, r => {
			const splits = fan(r, 5, [0, 0.16], 690 * jit(r, 0.05), 0.62)
			const throat = makeSvf(620, 3)
			const coat = makeSvf(800, 1)
			const low = thump(46, 80, 0.03)
			return (t, u) =>
				splits(t) +
				throat.bpDyn(r(), 900 - 480 * u, 3) *
					hum(t - 0.05, 0.025, 0.13) *
					(0.55 + 0.45 * Math.sin(TAU * 38 * t)) *
					1.3 +
				coat.bp(r()) * Math.exp(-t / 0.04) * 1.4 +
				low(t) * Math.exp(-t / 0.09) * 0.7
		}),
	// The fan goes up, ever higher, and the claw draws its arc over the ground.
	stalker_close: v =>
		wave(0.95, 0.58, 9421 + v * 997, r => {
			const opens = fan(r, 11, [0, 0.56], 520 * jit(r, 0.05), 2.5)
			const claw = scratch(r, 1700 * jit(r, 0.05))
			return t => {
				const arc = rise(t, 0.4, 0.95)
				return (
					flare(t) * 0.75 +
					opens(t) * 0.75 +
					claw(arc ** 0.7 * smaller(1, (0.95 - t) / 0.03), 0.7 + 0.8 * Math.sin(Math.PI * arc)) * 0.6
				)
			}
		}),
	stalker_crossing: v =>
		wave(0.725, 0.64, 9461 + v * 997, r => {
			const strikes = knocks(r, 760 * jit(r, 0.05), STRIKES)
			const claw = scratch(r, 2000)
			const rush = makeSvf(700, 1.3)
			const throat = makeSvf(480, 3)
			return t => {
				const comes = rise(t, 0.34, 0.725)
				const bites = Number.sumAll(Array.map(STRIKES, one => hum(t - one.at, 0.002, 0.022)))
				return (
					strikes(t) +
					claw(bites) * 0.4 +
					flare(t - 0.3) * 0.9 +
					(rush.bpDyn(r(), 500 + 1300 * comes, 1.3) +
						throat.bpDyn(r(), 380 + 260 * comes, 3) * (0.5 + 0.5 * Math.sin(TAU * 31 * t)) * 0.7) *
						comes ** 1.5
				)
			}
		}),
	// His breath leaves him, he sinks into the snow, and the fan falls shut for the last time.
	stalker_die: v =>
		wave(1.25, 0.78, 9501 + v * 997, r => {
			const throat = makeSvf(700, 3)
			const breath = makeSvf(1500, 1.2)
			const body = makeSvf(560, 0.9)
			const snow = makeSvf(1700, 1)
			const low = thump(38, 30, 0.5)
			const shuts = fan(r, 10, [0.6, 1.05], 880 * jit(r, 0.05), 0.42)
			return (t, u) => {
				const falls = t - 0.42
				const thud = falls < 0 ? 0 : Math.exp(-falls / 0.09)
				const sigh = hum(t, 0.03, 0.17) * (1 - rise(t, 0.4, 0.6))
				return (
					(throat.bpDyn(r(), 860 - 700 * t, 3) * (0.55 + 0.45 * Math.sin(TAU * (34 - 22 * t) * t)) * 1.4 +
						breath.bp(r()) * 0.8) *
						sigh +
					(body.bp(r()) * 1.8 + low(t)) * thud +
					snow.bp(r()) * hum(falls, 0.02, 0.12) * 0.8 +
					shuts(t) * (0.75 - 0.4 * u)
				)
			}
		}),
	// Four paws at once in the snow.
	stalker_land: v =>
		wave(0.3, 0.66, 9541 + v * 997, r => {
			const low = thump(46, 85, 0.024)
			const snow = makeSvf(1300 * jit(r, 0.08), 1)
			const claws = fragments(r, 6, 0, 0.05, [1000, 2300], 0.008)
			return t =>
				low(t) * Math.exp(-t / 0.075) * 1.1 +
				snow.bp(r()) * (Math.exp(-t / 0.03) + hum(t - 0.02, 0.01, 0.06) * 0.6) * 1.4 +
				claws(t) * 0.4
		}),
	stalker_nail: v =>
		wave(0.55, 0.56, 9581 + v * 997, r => {
			const taps = knocks(r, 1050 * jit(r, 0.05), TAPS)
			const claw = scratch(r, 2500)
			return t => {
				const rakes = rise(t, 0.34, 0.55)
				return glint(t) * 0.7 + taps(t) + claw(rakes ** 1.4 * smaller(1, (0.55 - t) / 0.02), 0.8 + 0.5 * rakes) * 0.4
			}
		}),
	stalker_spring: v =>
		wave(0.24, 0.52, 9621 + v * 997, r => {
			const claws = fragments(r, 5, 0, 0.04, [900, 2100], 0.009)
			const kick = makeSvf(1500, 1)
			const coat = makeSvf(700, 1.1)
			return (t, u) =>
				claws(t) * 0.6 +
				kick.bp(r()) * Math.exp(-t / 0.022) +
				coat.bpDyn(r(), 520 + 800 * Math.sin(Math.PI * u), 1.1) * hum(t - 0.01, 0.025, 0.07) * 1.3
		}),
	// Two feet a moment apart, as he trots: the pads are soft, the claws are not.
	stalker_step: v =>
		wave(0.13, 0.34, 9661 + v * 997, r => {
			const claws = knocks(r, 1250 * jit(r, 0.1), [
				{at: 0.004, by: 1},
				{at: 0.036 + r() * 0.006, by: 1.14}
			])
			const pad = makeSvf(480 * jit(r, 0.08), 1)
			return t => claws(t) * 0.45 + pad.bp(r()) * (Math.exp(-t / 0.018) + hum(t - 0.034, 0.002, 0.018) * 0.8) * 1.5
		}),
	stalker_swing: v =>
		wave(0.23, 0.55, 9701 + v * 997, r => {
			const air = makeSvf(1000, 1.3)
			const claws = makeSvf(2300, 4)
			const by = jit(r, 0.06)
			return (t, u) => {
				const swell = Number.max(0, Math.sin(Math.PI * u ** 0.62)) ** 1.6
				const noise = r()
				return (
					(air.bpDyn(noise, (560 + 1000 * swell) * by, 1.3) * 1.3 +
						claws.bpDyn(noise, (1600 + 1100 * swell) * by, 4) * (0.6 + 0.4 * Math.sin(TAU * 64 * t)) * 0.3) *
					swell
				)
			}
		})
}
