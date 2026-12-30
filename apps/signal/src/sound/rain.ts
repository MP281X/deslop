// Wind and rain crossfade through their seam.
import {Array, MutableRef, Number, Predicate, Schema, Option, String, Tuple} from 'effect'

import {SR, makeSvf, prng} from './tone.ts'

import {xor} from '#render/dice.ts'
import {f32, forRange, larger, smaller} from '#rules/math.ts'

type Random = () => number
type Filter = (frequency: number, q: number) => (input: number) => number
type Sample = (t: number, u: number, noise: Random) => number
type Make = (roll: Random, bp: Filter) => Sample
type Drop = {readonly at: number; readonly decay: number; readonly gain: number; readonly pitch: number}

function drops(roll: Random, rate: number, low: number, high: number, duration: number) {
	const live = MutableRef.make(Array.empty<Drop>())
	const next = MutableRef.make(0)
	return (t: number) => {
		if (t >= next.current) {
			const more = Array.unfold(next.current, at => {
				if (at > t) return Option.none()
				next.current = at + -Math.log(1 - roll() * 0.999) / rate
				const pitch = 2 * Math.PI * (low + (high - low) * roll())

				return Option.some(
					Tuple.make({at: t, decay: duration * (0.5 + roll()), gain: roll() ** 2.2, pitch}, next.current)
				)
			})
			live.current = Array.appendAll(live.current, more)
		}
		const sum = MutableRef.make(0)
		const total = live.current.length
		forRange(0, total, index => {
			const i = Number.decrement(total) - index
			const drop = live.current[i]
			if (Predicate.isUndefined(drop)) return
			const age = t - drop.at
			if (age > drop.decay * 7) {
				const last = Number.decrement(live.current.length)
				live.current[i] = live.current[last] ?? drop
				live.current.length = last
			} else {
				sum.current += Math.sin(age * drop.pitch) * Math.exp(-age / drop.decay) * drop.gain
			}
		})
		return sum.current
	}
}

export type WeatherKind = typeof WeatherKind.Type
export const WeatherKind = Schema.Literals(['stone', 'cloth', 'leaf', 'cascade', 'rapids', 'ridge'])
const SOUNDS: Record<WeatherKind, readonly [number, number, number, Make]> = {
	cascade: [
		3.7,
		22_050,
		0.5,
		(_, bp) => {
			const roar = bp(145, 0.65)
			const spray = bp(3200, 0.55)
			return (t, _u, n) => roar(n()) * (2 + 0.3 * Math.sin(t * 5)) + spray(n()) * 0.32
		}
	],
	cloth: [
		2.1,
		22_050,
		0.5,
		(roll, bp) => {
			const a = bp(1050, 1.1)
			const b = bp(700, 1.3)
			const state = {gain: 0, next: 0}
			return (t, _u, n) => {
				if (t >= state.next) {
					state.next = t + 0.012 + 0.07 * roll()
					state.gain = larger(state.gain, 0.25 + 0.75 * roll() * roll())
				}
				state.gain *= 0.9955
				const w = n()
				return (a(w) + b(w) * 0.8) * state.gain
			}
		}
	],
	leaf: [
		2.7,
		22_050,
		0.5,
		(roll, bp) => {
			const a = bp(3000, 1)
			const flicks = drops(roll, 95, 1500, 4400, 0.0026)
			const gust = MutableRef.make(0)
			return (t, _u, n) => {
				gust.current += (n() - gust.current) * 0.004
				const amount = smaller(1, Math.abs(gust.current) * 22)
				return a(n()) * 0.3 * (0.3 + amount) + flicks(t) * (0.25 + amount)
			}
		}
	],
	rapids: [
		3.3,
		22_050,
		0.5,
		(roll, bp) => {
			const wash = bp(760, 0.65)
			const bubble = drops(roll, 55, 480, 1800, 0.009)
			return (t, _u, n) => wash(n()) * 0.8 + bubble(t) * 0.45
		}
	],
	ridge: [
		4.1,
		22_050,
		0.5,
		(_, bp) => {
			const air = bp(230, 0.6)
			const whistle = bp(540, 5)
			return (t, _u, n) => air(n()) + whistle(n()) * (0.14 + 0.12 * Math.sin(t * 3))
		}
	],
	stone: [
		2.6,
		22_050,
		0.5,
		(roll, bp) => {
			const a = bp(3300, 0.7)
			const b = bp(1500, 0.9)
			const fine = drops(roll, 150, 1700, 5200, 0.0016)
			const heavy = drops(roll, 16, 700, 1500, 0.006)
			return (t, _u, n) => a(n()) * 0.34 + b(n()) * 0.16 + fine(t) * 0.5 + heavy(t) * 0.34
		}
	]
}

export function weatherSound(name: WeatherKind) {
	const [seconds, rate, peak, make] = SOUNDS[name]
	const seed = Array.reduce(name, 7, (sum, c) =>
		Math.imul(sum * 31 + (Option.getOrUndefined(String.codePointAt(c, 0)) ?? 0), 1)
	)
	const random = prng(seed)
	const noise = prng(xor(seed, 0x5b_d1))
	const length = Math.floor(seconds * rate)
	const over = peak === 0.5 ? Math.floor(0.15 * rate) : 0
	const samples = new Float32Array(length + over)
	const sample = make(
		() => 0.5 + 0.5 * random(),
		(frequency, q) => {
			const filter = makeSvf((frequency * SR) / rate, q)
			return x => filter.bp(x)
		}
	)
	forRange(0, samples.length, i => {
		samples[i] = sample(i / rate, i / length, noise)
	})
	forRange(0, over, i => {
		samples[i] = f32(samples, i) * Math.sqrt(i / over) + f32(samples, length + i) * Math.sqrt(1 - i / over)
	})
	const top = MutableRef.make(0)
	forRange(0, length, i => {
		top.current = larger(top.current, Math.abs(f32(samples, i)))
	})
	const gain = peak / top.current
	forRange(0, length, i => {
		samples[i] = f32(samples, i) * gain
	})
	return {rate, samples: samples.subarray(0, length)}
}
