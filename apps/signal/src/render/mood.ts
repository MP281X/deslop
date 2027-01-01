// The mood of a picture, in values alone: what colour the sun, the shade, the air, the lamps and the sky have at an hour,
// in a weather and in a place. The shading in light.wgsl reads only these names: another mood is another row here.
import {Array, Number, Record} from 'effect'

import type {hourOf} from './hour.ts'
import {shared} from './words.ts'

import {clamp, f32, larger, lerp} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const FIELDS = {
	// What reaches the shade: from above, from the horizon away from the sun and towards it, and from the ground.
	above: 'vec3f',
	// Of the far air, and as `glow` of the air towards the sun.
	air: 'vec3f',
	away: 'vec3f',
	below: 'vec3f',
	// Of a cloud in the light, and as `shadow` out of it.
	cloud: 'vec3f',
	glow: 'vec3f',
	// How thick the air is.
	haze: 'f32',
	// How many white heaps stand in the sky.
	heaps: 'f32',
	horizon: 'vec3f',
	ink: 'vec3f',
	lamp: 'vec3f',
	// How strong the lamps burn.
	lamps: 'f32',
	// How much of the sky a black lid covers.
	lid: 'f32',
	middle: 'vec3f',
	shadow: 'vec3f',
	// How hard the light breaks through that lid.
	shafts: 'f32',
	sun: 'vec3f',
	// How much of the sky the brush sweeps with thin cloud.
	sweep: 'f32',
	toward: 'vec3f',
	zenith: 'vec3f'
} as const
const ROWS = {
	day: {
		above: [0.4, 0.49, 0.74],
		air: [0.55, 0.7, 0.83],
		away: [0.33, 0.4, 0.62],
		below: [0.47, 0.41, 0.36],
		cloud: [1, 0.965, 0.88],
		glow: [0.88, 0.89, 0.83],
		haze: 0.0046,
		heaps: 0.8,
		horizon: [0.7, 0.84, 0.92],
		ink: [0.085, 0.07, 0.085],
		lamp: [1, 0.62, 0.24],
		lamps: 0,
		lid: 0,
		middle: [0.27, 0.55, 0.84],
		shadow: [0.76, 0.79, 0.88],
		shafts: 0,
		sun: [1.42, 1.31, 1.09],
		sweep: 0.4,
		toward: [0.48, 0.46, 0.54],
		zenith: [0.07, 0.27, 0.62]
	},
	dusk: {
		above: [0.4, 0.33, 0.6],
		air: [0.6, 0.42, 0.53],
		away: [0.3, 0.24, 0.48],
		below: [0.38, 0.27, 0.33],
		cloud: [1, 0.74, 0.44],
		glow: [1.12, 0.76, 0.37],
		haze: 0.003,
		heaps: 0.08,
		horizon: [1, 0.69, 0.37],
		ink: [0.085, 0.055, 0.085],
		lamp: [1, 0.58, 0.2],
		lamps: 0.72,
		lid: 0,
		middle: [0.78, 0.4, 0.39],
		shadow: [0.74, 0.41, 0.43],
		shafts: 0,
		sun: [1.55, 1.06, 0.62],
		sweep: 1,
		toward: [0.58, 0.36, 0.44],
		zenith: [0.34, 0.2, 0.38]
	},
	night: {
		above: [0.28, 0.37, 0.62],
		air: [0.17, 0.23, 0.4],
		away: [0.2, 0.26, 0.48],
		below: [0.13, 0.13, 0.22],
		cloud: [0.36, 0.44, 0.63],
		glow: [0.36, 0.43, 0.62],
		haze: 0.0066,
		heaps: 0.45,
		horizon: [0.3, 0.39, 0.59],
		ink: [0.03, 0.03, 0.06],
		lamp: [1, 0.56, 0.18],
		lamps: 1.25,
		lid: 0,
		middle: [0.12, 0.19, 0.38],
		shadow: [0.13, 0.18, 0.34],
		shafts: 0,
		sun: [0.5, 0.61, 0.84],
		sweep: 0.35,
		toward: [0.19, 0.22, 0.38],
		zenith: [0.035, 0.06, 0.16]
	},
	// After the rain: violet air, cream where the sun comes through, lamps lit early.
	rained: {
		above: [0.4, 0.36, 0.58],
		air: [0.49, 0.43, 0.62],
		away: [0.31, 0.27, 0.46],
		below: [0.36, 0.28, 0.32],
		cloud: [0.66, 0.57, 0.74],
		glow: [1, 0.8, 0.6],
		haze: 0.0084,
		heaps: 0.3,
		horizon: [0.82, 0.68, 0.74],
		ink: [0.075, 0.055, 0.075],
		lamp: [1, 0.58, 0.2],
		lamps: 0.42,
		lid: 0,
		middle: [0.5, 0.42, 0.63],
		shadow: [0.45, 0.38, 0.57],
		shafts: 0,
		sun: [1.46, 1.16, 0.8],
		sweep: 0.6,
		toward: [0.56, 0.45, 0.51],
		zenith: [0.33, 0.27, 0.47]
	},
	// A storm that breaks at the horizon: charcoal above, peach along the ground, lavender in every shade.
	squall: {
		above: [0.6, 0.56, 0.83],
		air: [0.42, 0.38, 0.52],
		away: [0.48, 0.44, 0.68],
		below: [0.5, 0.42, 0.55],
		cloud: [0.37, 0.32, 0.38],
		glow: [0.97, 0.67, 0.43],
		haze: 0.0088,
		heaps: 0,
		horizon: [0.98, 0.67, 0.4],
		ink: [0.06, 0.05, 0.075],
		lamp: [1, 0.58, 0.2],
		lamps: 0.8,
		lid: 1,
		middle: [0.225, 0.19, 0.25],
		shadow: [0.225, 0.19, 0.25],
		shafts: 1,
		sun: [1.3, 0.96, 0.74],
		sweep: 0,
		toward: [0.66, 0.52, 0.6],
		zenith: [0.115, 0.1, 0.145]
	},
	// Under rain and low cloud: the sun is weak, the shade light and the air near.
	storm: {
		above: [0.47, 0.52, 0.64],
		air: [0.47, 0.52, 0.6],
		away: [0.37, 0.41, 0.53],
		below: [0.35, 0.33, 0.36],
		cloud: [0.52, 0.56, 0.62],
		glow: [0.76, 0.75, 0.7],
		haze: 0.0098,
		heaps: 0,
		horizon: [0.76, 0.77, 0.74],
		ink: [0.07, 0.065, 0.08],
		lamp: [1, 0.62, 0.24],
		lamps: 0.75,
		lid: 1,
		middle: [0.31, 0.36, 0.44],
		shadow: [0.31, 0.36, 0.44],
		shafts: 0.35,
		sun: [0.98, 0.94, 0.86],
		sweep: 0,
		toward: [0.47, 0.47, 0.54],
		zenith: [0.17, 0.2, 0.27]
	}
} satisfies Readonly<Record<string, Readonly<Record<string, number | Vec3>>>>
// What mist covers, the sky as well, and its colour by day.
const MISTY = ['air', 'cloud', 'glow', 'horizon', 'middle', 'shadow', 'zenith'] as const
const PALE: Vec3 = [0.8, 0.82, 0.84]
// Seconds until the ground is wet: soon after the rain begins.
const SOAKS = 9
// Seconds until it is dry again: what the rain leaves behind is worth a walk.
const DRIES = 260

export const MOOD = shared('Mood', FIELDS)

const ROW_WORDS = Record.map(ROWS, mood => {
	const words = new Float32Array(MOOD.words)
	const run = MOOD.open(words)
	for (const name of Record.keys(FIELDS)) run[name].set(Array.ensure(mood[name]))
	return words
})

// Goes on from one mood towards another.
function blend(out: Float32Array, to: Float32Array, share: number) {
	out.set(Array.makeBy(out.length, i => lerp(f32(out, i), f32(to, i), share)))
}

export class Mood {
	// How much of the rain still lies, 0 to 1.
	wet = 0
	readonly words = new Float32Array(MOOD.words)
	private readonly run = MOOD.open(this.words)
	private readonly storm = new Float32Array(MOOD.words)
	private time = 0

	// `cold` is how much of the place lies under snow and wind.
	step(hour: ReturnType<typeof hourOf>, time: number, cold: number) {
		const dt = clamp(time - this.time, 0, 0.1)
		this.time = time
		this.wet = clamp(hour.rain, this.wet - dt / DRIES, this.wet + dt / SOAKS)
		const late = larger(0, Number.decrement(hour.night * 2))
		const heat = Math.sin(Math.PI * hour.night) ** 2
		this.words.set(ROW_WORDS.day)
		blend(this.words, ROW_WORDS.dusk, clamp(hour.night * 2))
		blend(this.words, ROW_WORDS.night, late)
		blend(this.words, ROW_WORDS.rained, this.wet * (1 - hour.rain) * (1 - 0.7 * late))
		this.storm.set(ROW_WORDS.storm)
		blend(this.storm, ROW_WORDS.squall, larger(cold, heat))
		blend(this.words, this.storm, hour.rain * (1 - 0.72 * late))
		const thick = 0.62 * hour.fog
		const dim = 1 - 0.7 * late
		for (const part of MISTY) {
			this.run[part].set(Array.map(PALE, (one, i) => lerp(f32(this.run[part], i), one * dim, thick)))
		}
		this.run.haze.set([f32(this.run.haze, 0) * (1 + 5 * hour.fog)])
	}
}
