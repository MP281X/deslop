// One short slice of weather at a time. Wind and rain crossfade through
// their seam, while each tear and roll has its own start and end.
import {Array, MutableRef, Number, Predicate, Schema, Option, String, Tuple} from 'effect'

import {SR, makeSvf, prng} from './synth.ts'

import {xor} from '#render/dice.ts'
import {atNum, forRange, larger, smaller, smooth} from '#rules/math.ts'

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

function tear(roll: Random, bp: Filter) {
	const high = bp(2600, 0.7)
	const mid = bp(1200, 0.8)
	const low = bp(420, 0.8)
	const cracks = [
		{at: 0, decay: 0.035, gain: 1},
		...Array.unfold(0.05, at => {
			if (at >= 0.62) return Option.none()
			const gain = (0.3 + 0.7 * roll()) * (1 - at * 1.05)
			return Option.some(Tuple.make({at, decay: 0.01 + 0.03 * roll(), gain}, at + (0.025 + 0.07 * roll())))
		})
	]
	return (t: number, _u: number, n: Random) => {
		const level = MutableRef.make(0)
		for (const crack of cracks) if (t >= crack.at) level.current += crack.gain * Math.exp(-(t - crack.at) / crack.decay)
		const w = n()
		return (
			(high(w) * 1.1 * Math.exp(-t * 2.4) + mid(w) * 1.1) * level.current +
			low(n()) * (level.current * 0.9 + 0.5 * Math.exp(-t / 0.4)) * 1.2
		)
	}
}
function rumble(r: Random, bp: Filter) {
	const low = bp(95, 0.8)
	const body = bp(240, 0.8)
	const grain = bp(720, 0.8)
	const lumps = Array.unfold(0.02, at => {
		if (at >= 4.2) return Option.none()
		const gain = (0.35 + 0.65 * r()) * Math.exp(-at / 2.1)
		const up = 0.05 + 0.13 * r()
		return Option.some(Tuple.make({at, down: 0.22 + 0.4 * r(), gain, up}, at + (0.16 + 0.5 * r())))
	})
	return (t: number, u: number, n: Random) => {
		const level = MutableRef.make(0)
		for (const lump of lumps) {
			const a = t - lump.at
			if (a > 0) level.current += lump.gain * (1 - Math.exp(-a / lump.up)) * Math.exp(-a / lump.down) * 1.6
		}
		const e = level.current * smooth(u, 1, 0.86)
		const w = n()
		return low(n()) * e * 1.5 + body(w) * e * 1.4 + grain(w) * e * e * 1.1
	}
}

export type WeatherKind = typeof WeatherKind.Type
export const WeatherKind = Schema.Literals(['stone', 'cloth', 'leaf', 'tear0', 'tear1', 'roll0', 'roll1', 'roll2'])
const SOUNDS: Record<WeatherKind, readonly [number, number, number, Make]> = {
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
	roll0: [5.6, 11_025, 0.95, rumble],
	roll1: [6.2, 11_025, 0.95, rumble],
	roll2: [5, 11_025, 0.95, rumble],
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
	],
	tear0: [1.15, 22_050, 0.95, tear],
	tear1: [1.15, 22_050, 0.95, tear]
}

export class Bake {
	readonly rate: number
	readonly samples: Float32Array<ArrayBuffer>
	private readonly length: number
	private readonly noise: Random
	private readonly sample: Sample
	private readonly peak: number
	private cursor = 0
	constructor(name: WeatherKind) {
		const [seconds, rate, peak, make] = SOUNDS[name]
		const seed = Array.reduce(name, 7, (sum, c) =>
			Math.imul(sum * 31 + (Option.getOrUndefined(String.codePointAt(c, 0)) ?? 0), 1)
		)
		const random = prng(seed)
		this.noise = prng(xor(seed, 0x5b_d1))
		this.rate = rate
		this.peak = peak
		this.length = Math.floor(seconds * rate)
		const over = peak === 0.5 ? Math.floor(0.15 * rate) : 0
		this.samples = new Float32Array(this.length + over)
		this.sample = make(
			() => 0.5 + 0.5 * random(),
			(frequency, q) => {
				const filter = makeSvf((frequency * SR) / rate, q)
				return x => filter.bp(x)
			}
		)
	}
	fillBlock() {
		const end = smaller(this.samples.length, this.cursor + 512)
		forRange(this.cursor, end, i => {
			this.samples[i] = this.sample(i / this.rate, i / this.length, this.noise)
		})
		this.cursor = end
		return end >= this.samples.length
	}
	finish() {
		const over = this.samples.length - this.length
		forRange(0, over, i => {
			this.samples[i] =
				atNum(this.samples, i) * Math.sqrt(i / over) + atNum(this.samples, this.length + i) * Math.sqrt(1 - i / over)
		})
		const top = MutableRef.make(0)
		forRange(0, this.length, i => {
			top.current = larger(top.current, Math.abs(atNum(this.samples, i)))
		})
		const gain = this.peak / top.current
		forRange(0, this.length, i => {
			this.samples[i] = atNum(this.samples, i) * gain
		})
		return this.samples.subarray(0, this.length)
	}
}
