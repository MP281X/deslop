// Wind and rain crossfade through their seam.
import {Array, MutableRef, Option, Tuple} from 'effect'

import {looped, makeSvf, prng} from './tone.ts'
import type {Random, Sounds} from './tone.ts'

import {xor} from '#render/dice.ts'
import {larger, smaller} from '#rules/math.ts'

const RATE = 22_050

type Filter = (frequency: number, q: number) => (input: number) => number
type Sample = (t: number, noise: Random) => number
type Make = (roll: Random, bp: Filter) => Sample
type Drop = {readonly at: number; readonly decay: number; readonly gain: number; readonly pitch: number}

function rings(drop: Drop, t: number) {
	return t - drop.at <= drop.decay * 7
}

function drops(roll: Random, rate: number, band: readonly [low: number, high: number], duration: number) {
	const live = MutableRef.make(Array.empty<Drop>())
	const next = MutableRef.make(0)
	return (t: number) => {
		if (t >= next.current) {
			const more = Array.unfold(next.current, at => {
				if (at > t) return Option.none()
				next.current = at + -Math.log(1 - roll() * 0.999) / rate
				const pitch = 2 * Math.PI * (band[0] + (band[1] - band[0]) * roll())
				return Option.some(
					Tuple.make({at: t, decay: duration * (0.5 + roll()), gain: roll() ** 2.2, pitch}, next.current)
				)
			})
			live.current = [...Array.filter(live.current, drop => rings(drop, t)), ...more]
		}
		return Array.reduce(live.current, 0, (sum, drop) => {
			const age = t - drop.at
			return rings(drop, t) ? sum + Math.sin(age * drop.pitch) * Math.exp(-age / drop.decay) * drop.gain : sum
		})
	}
}

function loop(seed: number, seconds: number, make: Make) {
	return () => {
		const random = prng(seed)
		const noise = prng(xor(seed, 0x5b_d1))
		const length = Math.floor(seconds * RATE)
		const seam = Math.floor(0.15 * RATE)
		const sample = make(
			() => 0.5 + 0.5 * random(),
			(frequency, q) => {
				const filter = makeSvf(frequency, q, RATE)
				return x => filter.bp(x)
			}
		)
		const samples = looped(
			Float32Array.from({length: length + seam}, (_, i) => sample(i / RATE, noise)),
			seam
		)
		const gain = 0.5 / Array.reduce(samples, 0, (top, value) => larger(top, Math.abs(value)))
		return {rate: RATE, samples: Float32Array.from(samples, value => value * gain)}
	}
}

export const WEATHER_SOUNDS = {
	cascade: loop(4_164_567_245, 3.7, (_, bp) => {
		const roar = bp(145, 0.65)
		const spray = bp(3200, 0.55)
		return (t, n) => roar(n()) * (2 + 0.3 * Math.sin(t * 5)) + spray(n()) * 0.32
	}),
	cloth: loop(295_160_435, 2.1, (roll, bp) => {
		const a = bp(1050, 1.1)
		const b = bp(700, 1.3)
		const state = {gain: 0, next: 0}
		return (t, n) => {
			if (t >= state.next) {
				state.next = t + 0.012 + 0.07 * roll()
				state.gain = larger(state.gain, 0.25 + 0.75 * roll() * roll())
			}
			state.gain *= 0.9955
			const w = n()
			return (a(w) + b(w) * 0.8) * state.gain
		}
	}),
	leaf: loop(9_782_245, 2.7, (roll, bp) => {
		const a = bp(3000, 1)
		const flicks = drops(roll, 95, [1500, 4400], 0.0026)
		const gust = MutableRef.make(0)
		return (t, n) => {
			gust.current += (n() - gust.current) * 0.004
			const amount = smaller(1, Math.abs(gust.current) * 22)
			return a(n()) * 0.3 * (0.3 + amount) + flicks(t) * (0.25 + amount)
		}
	}),
	rapids: loop(979_336_638, 3.3, (roll, bp) => {
		const wash = bp(760, 0.65)
		const bubble = drops(roll, 55, [480, 1800], 0.009)
		return (t, n) => wash(n()) * 0.8 + bubble(t) * 0.45
	}),
	ridge: loop(308_912_900, 4.1, (_, bp) => {
		const air = bp(230, 0.6)
		const whistle = bp(540, 5)
		return (t, n) => air(n()) + whistle(n()) * (0.14 + 0.12 * Math.sin(t * 3))
	}),
	stone: loop(310_174_910, 2.6, (roll, bp) => {
		const a = bp(3300, 0.7)
		const b = bp(1500, 0.9)
		const fine = drops(roll, 150, [1700, 5200], 0.0016)
		const heavy = drops(roll, 16, [700, 1500], 0.006)
		return (t, n) => a(n()) * 0.34 + b(n()) * 0.16 + fine(t) * 0.5 + heavy(t) * 0.34
	})
} satisfies Sounds
