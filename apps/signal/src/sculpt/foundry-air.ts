// What hangs in the air: smoke, a glow round every light, falling metal and its splashes. Small squares, the far ones first.
import {Array, Number, Order, Struct, pipe} from 'effect'

import type {Ask} from './foundry-crew.ts'
import type {Lamp} from './foundry-solid.ts'
import {chance} from './foundry-wear.ts'
import {Numbers} from './numbers.ts'

import {forRange, soft} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// What falls from both pours, and where it splashes.
const FALLS = [
	{at: [-6.55, 4.46, -8.52], half: 0.36, long: 3.32, splash: 1.25, to: 1.15},
	{at: [-7.98, 6.02, -21.66], half: 0.98, long: 27, splash: 3.4, to: -21}
] as const
const HAZE = {fall: 2, glow: 1, smoke: 0, splash: 3} as const
const GRID = 5

// Three puffs on one picture.
const TALL = [0.515, 0.11, 0.995, 0.46] as const
const LOW = [0.005, 0.53, 0.475, 0.985] as const
const THIN = [0.02, 0, 0.48, 0.35] as const

const SMOKES: readonly SmokeOptions[] = [
	{at: [-12.5, 1.5, -30], picture: LOW, size: [15, 11], thick: 0.85, yaw: 0.25},
	{at: [-7, 6, -44], picture: THIN, size: [17, 12], thick: 0.7, yaw: 0.2},
	{at: [-16, -5, -40], isMirrored: true, picture: LOW, size: [18, 13], thick: 0.8, yaw: 0.3},
	{at: [4, -9, -38], picture: LOW, size: [15, 10], thick: 0.75, yaw: 0.1},
	{at: [19, -7, -23], picture: LOW, size: [11, 8.5], thick: 0.8, yaw: -0.5},
	{at: [23, -11, -30], isMirrored: true, picture: TALL, size: [13, 10], thick: 0.8, yaw: -0.6},
	{at: [13, -10, -19], picture: TALL, size: [9, 7], thick: 0.7, yaw: -0.5},
	{at: [10, 11, -72], picture: THIN, size: [26, 15], thick: 0.6, yaw: 0.05},
	{at: [-20, 12, -78], picture: TALL, size: [28, 17], thick: 0.6, yaw: 0.2},
	{at: [32, 12, -66], isMirrored: true, picture: LOW, size: [22, 14], thick: 0.55, yaw: -0.45},
	{at: [-3, -12, -26], picture: TALL, size: [12, 8], thick: 0.7, yaw: 0.15},
	{at: [30, -8, -52], picture: LOW, size: [16, 11], thick: 0.7, yaw: -0.5},
	{at: [12, -8, -58], isMirrored: true, picture: THIN, size: [16, 11], thick: 0.7, yaw: -0.1},
	{at: [-1, 16, -92], picture: LOW, size: [34, 19], thick: 0.5, yaw: 0.1}
]

export type SmokeOptions = {
	readonly at: Vec3
	readonly isMirrored?: boolean
	readonly picture: typeof TALL | typeof LOW | typeof THIN
	readonly size: readonly [number, number]
	readonly thick: number
	readonly yaw: number
}

export type Card = {
	readonly at: Vec3
	readonly half: number
	readonly high: number
	readonly kind: number
	readonly low: number
	readonly phase: number
	readonly thick: number
}

export class Air {
	readonly kinds = new Numbers()
	readonly offsets = new Numbers()
	readonly places = new Numbers()
	readonly spots = new Numbers()
	readonly triangles = new Numbers()
	private rolled = 5

	private get count() {
		return this.places.length / 3
	}

	smoke(one: SmokeOptions) {
		const first = this.count
		forRange(0, Number.increment(GRID), row => {
			forRange(0, Number.increment(GRID), column => {
				const u = column / GRID
				const v = row / GRID
				const x = (u - 0.5) * one.size[0]
				this.places.add(
					one.at[0] + Math.cos(one.yaw) * x,
					one.at[1] + v * one.size[1],
					one.at[2] - Math.sin(one.yaw) * x
				)
				this.offsets.add(0, 0)
				this.spots.add(
					one.picture[0] + (one.picture[2] - one.picture[0]) * (one.isMirrored === true ? 1 - u : u),
					one.picture[3] + (one.picture[1] - one.picture[3]) * v
				)
				const edge = soft(u < 0.5 ? u : 1 - u, 0, 0.14) * soft(v, 0, 0.16) * soft(1 - v, 0, 0.08)
				this.kinds.add(HAZE.smoke, one.thick, edge, chance(this.rolled) * 9)
				this.rolled += 1
			})
		})
		forRange(0, GRID * GRID, index => {
			const corner = first + index + Math.floor(index / GRID)
			const above = Number.increment(corner + GRID)
			this.triangles.add(
				corner,
				Number.increment(corner),
				Number.increment(above),
				corner,
				Number.increment(above),
				above
			)
		})
	}

	card(card: Card) {
		const first = this.count
		const foot = card.kind === HAZE.glow ? -1 : 0
		for (const corner of [
			{across: -1, rise: card.low, up: foot},
			{across: 1, rise: card.low, up: foot},
			{across: 1, rise: card.high, up: 1},
			{across: -1, rise: card.high, up: 1}
		]) {
			this.places.add(...card.at)
			this.offsets.add(corner.across * card.half, corner.rise)
			this.spots.add(corner.across, corner.up)
			this.kinds.add(
				card.kind,
				card.thick,
				card.kind === HAZE.fall ? (card.high - card.low) / card.half : 1,
				card.phase
			)
		}
		this.triangles.add(first, Number.increment(first), first + 2, first, first + 2, first + 3)
	}

	// Smoke fades where it meets a wall, and everything takes the light of where it hangs.
	light(ask: Ask) {
		const gaps = ask('gap', Float32Array.from(this.places.plain()))
		const kinds = Float32Array.from(this.kinds.plain(), (value, index) => {
			const corner = Math.floor(index / 4)
			return index % 4 === 2 && this.kinds.plain()[corner * 4] === HAZE.smoke
				? value * soft(gaps[corner] ?? 0, 0.15, 2.4)
				: value
		})
		const asked = pipe(
			this.places.plain(),
			Array.chunksOf(3),
			Array.flatMap(at => [...at, 0, 0.7, 0.7])
		)
		const lit = ask('spot', Float32Array.from(asked))
		return {
			kinds,
			lights: Float32Array.from({length: this.count * 2}, (_, index) => {
				const own = Math.floor(index / 2) * 5
				return index % 2 === 0
					? Math.sqrt((lit[Number.increment(own)] ?? 0) / 0.8)
					: Math.sqrt((lit[own + 2] ?? 0) / 1.6)
			})
		}
	}
}

// How far off a thing hangs from where the fight begins.
function awayOf(spot: Vec3) {
	return Math.hypot(spot[0] + 2, spot[2])
}

// A glow round a lamp, if it hangs near enough.
function glowOf(lamp: Lamp) {
	const [x, y, z, size] = lamp
	if (y <= -6 || y >= 30) return []
	const isBig = size > 1.2
	const half = isBig ? Number.min(5.2, 2.2 + size * 0.55) : 0.75 + Math.sqrt(size) * 1.1
	return [
		{
			card: {
				at: [x, y, z],
				half,
				high: half,
				kind: HAZE.glow,
				low: -half,
				phase: 0,
				thick: isBig ? 0.42 : 0.5
			} satisfies Card,
			nearer: half
		}
	]
}

export function airOf(lamps: readonly Lamp[]) {
	const air = new Air()
	const falls = Array.flatMap(FALLS, (one, phase) => [
		{
			card: {at: one.at, half: one.half, high: 0, kind: HAZE.fall, low: -one.long, phase, thick: 1} satisfies Card,
			nearer: 0.1
		},
		{
			card: {
				at: [one.at[0], one.to, one.at[2]],
				half: one.splash,
				high: one.splash,
				kind: HAZE.splash,
				low: 0,
				phase,
				thick: 1
			} satisfies Card,
			nearer: 0.3
		}
	])
	const things = [
		...Array.map(SMOKES, smoke => ({
			far: awayOf(smoke.at),
			hang: () => {
				air.smoke(smoke)
			}
		})),
		...Array.map([...Array.flatMap(lamps, glowOf), ...falls], one => ({
			far: awayOf(one.card.at) - one.nearer,
			hang: () => {
				air.card(one.card)
			}
		}))
	]
	for (const thing of Array.sortWith(things, Struct.get('far'), Order.flip(Order.Number))) thing.hang()
	return air
}
