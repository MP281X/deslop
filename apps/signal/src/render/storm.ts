// Bolts live on the shared clock, not the camera. The same strike lights
// the clouds for everyone and reaches each ear after the sound has travelled.
import {Array, MutableHashMap, MutableRef, Number, Option, pipe} from 'effect'

import {weatherDice} from './dice.ts'
import {hourOf, staged} from './hour.ts'

import {larger, smaller, smooth} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const EVERY = 25
const LONE = 9
// Speed of sound in metres per second.
const SOUND = 343
export const STORM_SEED = 7
export const WIND = {speed: 7, x: 0.87, z: 0.5} as const

export type Bolt = {
	readonly at: number
	readonly great: boolean
	readonly high: number
	readonly seed: number
	readonly size: number
	readonly wide: number
	readonly x: number
	readonly y: number
	readonly z: number
}
export type Thunder = {readonly at: number; readonly dull: number; readonly heading: number; readonly loud: number}

function heading(at: number) {
	return weatherDice(STORM_SEED, Math.floor(at / 1245), 99) * 2 * Math.PI
}
function group(k: number) {
	const time = k * EVERY + weatherDice(STORM_SEED, k, 0) * 15
	if (hourOf(time).rain <= 0.6) return Array.empty<Bolt>()
	return Array.makeBy(weatherDice(STORM_SEED, k, 1) > 0.5 ? 3 : 2, i => {
		const great = i === 0
		const n = great ? 10 : 20 + Number.decrement(i) * 11
		const sign = n % 2 === 0 ? -1 : 1
		const angle =
			heading(time) +
			(great
				? (weatherDice(STORM_SEED, k, n) - 0.5) * 0.7
				: sign * (0.3 + 0.7 * weatherDice(STORM_SEED, k, n)) * Math.PI)
		const distance = great
			? 1300 + 1500 * weatherDice(STORM_SEED, k, Number.increment(n))
			: 2200 + 3000 * weatherDice(STORM_SEED, k, Number.increment(n))
		return {
			at: time + (great ? 0 : 0.12 + 0.5 * weatherDice(STORM_SEED, k, n + 2)),
			great,
			high: distance * (great ? 0.66 : 0.13 + 0.08 * weatherDice(STORM_SEED, k, n + 3)),
			seed: weatherDice(STORM_SEED, k, n + 5) * 40,
			size: great ? 1 : 0.3 + 0.2 * weatherDice(STORM_SEED, k, n + 4),
			wide: distance * (great ? 0.03 : 0.0062),
			x: Math.sin(angle) * distance,
			y: 0,
			z: Math.cos(angle) * distance
		} satisfies Bolt
	})
}

function single(j: number) {
	function roll(n: number) {
		return weatherDice(STORM_SEED, 5000 + j, n)
	}
	const at = j * LONE + roll(0) * 6
	if (roll(1) > 0.6 || hourOf(at).rain < 0.5) return Array.empty<Bolt>()
	const angle = heading(at) + (roll(2) - 0.5) * 2 * Math.PI
	const distance = 3400 + 2600 * roll(3)
	return [
		{
			at,
			great: false,
			high: distance * (0.12 + 0.08 * roll(4)),
			seed: roll(5) * 40,
			size: 0.2,
			wide: distance * 0.0062,
			x: Math.sin(angle) * distance,
			y: 0,
			z: Math.cos(angle) * distance
		}
	] satisfies Bolt[]
}

// How hard the wind blows, 0 to 1.
export function gustOf(t: number) {
	const puff = smooth(0.5 + 0.5 * Math.sin(t * 0.47 + STORM_SEED) * Math.sin(Number.increment(t * 0.19)), 0.1, 0.9)
	return Option.match(staged.current, {
		onNone: () => puff,
		onSome: sky => smaller(1, 2 * sky.wind * puff + larger(0, Number.decrement(2 * sky.wind)) * (1 - puff))
	})
}

const skies = MutableRef.make(staged.current)
const kept = MutableHashMap.empty<number, readonly Bolt[]>()
function strikes(k: number, make: (index: number) => readonly Bolt[]) {
	if (skies.current !== staged.current) {
		skies.current = staged.current
		MutableHashMap.clear(kept)
	}
	const key = k * 2 + (make === single ? 1 : 0)
	return pipe(
		kept,
		MutableHashMap.get(key),
		Option.getOrElse(() => {
			if (MutableHashMap.size(kept) > 40) MutableHashMap.clear(kept)
			const bolts = make(k)
			MutableHashMap.set(kept, key, bolts)
			return bolts
		})
	)
}
export function nearby(t: number, back: number) {
	const k = Math.floor(t / EVERY)
	const j = Math.floor(t / LONE)
	return [
		...Array.flatMap(Array.range(k - back, k), i => strikes(i, group)),
		...Array.flatMap(Array.range(j - back * 3, j), i => strikes(i, single))
	]
}
export function thunder(from: number, to: number, hero: Vec3) {
	return Array.flatMap(nearby(to, 2), bolt => {
		const dx = bolt.x - hero[0]
		const dz = bolt.z - hero[2]
		const distance = Math.hypot(dx, dz)
		const at = bolt.at + distance / SOUND
		if (at <= from || at > to) return Array.empty<Thunder>()
		return [
			{
				at,
				dull: smaller(1, distance / 4000),
				heading: Math.atan2(dx, dz),
				loud: bolt.size * smaller(1, 900 / distance)
			} satisfies Thunder
		]
	})
}
