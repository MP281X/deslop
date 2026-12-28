// The same wind and lightning as the street. The two sides of each loop
// run at slightly different speeds; the thunder is never looped.
import {Array, Effect, MutableHashMap, Number, Option, Predicate, pipe} from 'effect'

import type {Ear} from './flight.ts'
import {Bake} from './rain.ts'
import type {WeatherKind} from './rain.ts'

import {hourOf} from '#render/hour.ts'
import {STORM_SEED, WIND, thunder} from '#render/storm.ts'
import type {Thunder} from '#render/storm.ts'
import {clamp, larger, smooth} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const ROLLS = ['roll0', 'roll1', 'roll2'] as const
const SIDES = [-1, 1]
const QUIET = 0.004
const CLAPS = ['tear0', 'tear1', ...ROLLS] as const

type Loop = {readonly gain: GainNode; readonly src: AudioBufferSourceNode; still: number}
type Echo = {
	readonly cut: number
	readonly gain: number
	readonly kind: WeatherKind
	readonly pan: number
	readonly rate: number
	readonly when: number
}

export class Weather {
	private readonly audio: AudioContext
	private readonly to: AudioNode
	private readonly run: (effect: Effect.Effect<void>) => void
	private readonly buffers = MutableHashMap.empty<WeatherKind, AudioBuffer>()
	private readonly loops = MutableHashMap.empty<string, Loop>()
	private readonly queue = Array.empty<WeatherKind>()
	private cursor = 0
	private previous = -Infinity
	private lastRoll = 0
	private claps = 0
	constructor(audio: AudioContext, to: AudioNode, run: (effect: Effect.Effect<void>) => void) {
		this.audio = audio
		this.to = to
		this.run = run
	}
	private bake() {
		return Effect.gen({self: this}, function* () {
			yield* Effect.sleep('1 millis')
			while (this.cursor < this.queue.length) {
				const name = this.queue[this.cursor]
				if (Predicate.isUndefined(name)) return
				const recipe = new Bake(name)
				const slice = {end: performance.now() + 3}
				while (!recipe.fillBlock()) {
					if (performance.now() >= slice.end) {
						yield* Effect.sleep('1 millis')
						if (this.audio.state === 'closed') return
						slice.end = performance.now() + 3
					}
				}
				const samples = recipe.finish()
				const buffer = this.audio.createBuffer(1, samples.length, recipe.rate)
				buffer.copyToChannel(samples, 0)
				MutableHashMap.set(this.buffers, name, buffer)
				this.cursor = Number.increment(this.cursor)
				if (this.cursor < this.queue.length) yield* Effect.sleep('1 millis')
			}
		})
	}
	private need(name: WeatherKind) {
		if (!Array.contains(this.queue, name)) {
			const idle = this.cursor === this.queue.length
			this.queue[this.queue.length] = name
			if (idle) this.run(this.bake())
		}
		return MutableHashMap.get(this.buffers, name)
	}
	private start(key: string, buffer: AudioBuffer, side: number) {
		const src = this.audio.createBufferSource()
		const gain = this.audio.createGain()
		const pan = this.audio.createStereoPanner()
		src.buffer = buffer
		src.loop = true
		src.playbackRate.value = side < 0 ? 0.965 : 1.03
		gain.gain.value = 0
		pan.pan.value = side * 0.75
		src.connect(gain)
		gain.connect(pan)
		pan.connect(this.to)
		src.start(this.audio.currentTime, side < 0 ? 0 : buffer.duration * 0.43)
		const loop = {gain, src, still: 0}
		MutableHashMap.set(this.loops, key, loop)
		return loop
	}
	private hold(name: WeatherKind, side: number, level: number) {
		const key = name + (side < 0 ? 'left' : 'right')
		const loop = pipe(
			this.loops,
			MutableHashMap.get(key),
			Option.orElse(() =>
				level < QUIET ? Option.none<Loop>() : Option.map(this.need(name), buffer => this.start(key, buffer, side))
			),
			Option.getOrUndefined
		)
		if (Predicate.isUndefined(loop)) return
		const now: number = this.audio.currentTime
		loop.gain.gain.setTargetAtTime(level, now, 0.09)
		if (level >= QUIET) {
			loop.still = now
		} else if (now - loop.still > 1) {
			loop.src.stop()
			MutableHashMap.remove(this.loops, key)
		}
	}
	private echo(echo: Echo) {
		if (echo.gain < 0.02) return
		Option.map(this.need(echo.kind), buffer => {
			const src = this.audio.createBufferSource()
			const low = this.audio.createBiquadFilter()
			const gain = this.audio.createGain()
			const pan = this.audio.createStereoPanner()
			src.buffer = buffer
			src.playbackRate.value = echo.rate
			low.type = 'lowpass'
			low.frequency.value = echo.cut
			gain.gain.value = echo.gain
			pan.pan.value = echo.pan
			src.connect(low)
			low.connect(gain)
			gain.connect(pan)
			pan.connect(this.to)
			src.start(echo.when)
		})
	}
	private clap(c: Thunder, ear: Ear) {
		const near = 1 - smooth(c.dull, 0.3, 0.55)
		const k = 1.1 * c.loud ** 0.6
		const pan = clamp((Math.sin(c.heading) * ear.rx + Math.cos(c.heading) * ear.rz) * 0.75, -0.75, 0.75)
		const when = this.audio.currentTime + larger(0, c.at - this.previous)
		this.lastRoll = Number.increment(this.lastRoll + (this.claps % 2)) % 3
		this.claps = Number.increment(this.claps)
		this.echo({
			cut: 9000 - 6000 * c.dull,
			gain: k * near,
			kind: this.claps % 2 === 0 ? 'tear0' : 'tear1',
			pan,
			rate: 1.05 - 0.2 * c.dull,
			when
		})
		this.echo({
			cut: 700 + 3200 * (1 - c.dull) ** 1.5,
			gain: k * (0.75 + 0.25 * near),
			kind: ROLLS[this.lastRoll] ?? 'roll0',
			pan,
			rate: 1.08 - 0.25 * c.dull,
			when
		})
	}

	step(t: number, hero: Vec3, ear: Ear) {
		if (this.audio.state !== 'running') {
			this.previous = -Infinity
			return
		}
		this.wind(t, ear)
		if (t > this.previous && t - this.previous < 1) {
			for (const strike of thunder(this.previous, t, hero)) this.clap(strike, ear)
		}
		if (t > this.previous || this.previous - t > 1) this.previous = t
	}
	private wind(t: number, ear: Ear) {
		const rain = hourOf(t).rain
		if (rain > 0.3) for (const kind of CLAPS) this.need(kind)
		const wet = smooth(rain, 0.02, 0.9)
		const puff = smooth(0.5 + 0.5 * Math.sin(t * 0.47 + STORM_SEED) * Math.sin(Number.increment(t * 0.19)), 0.1, 0.9)
		for (const side of SIDES) {
			this.hold('stone', side, wet * (0.78 + 0.4 * puff) * 0.3)
			this.hold('cloth', side, wet * 0.32 * (side < 0 ? 1 : 0.8))
			this.hold(
				'leaf',
				side,
				0.3 * puff * (0.6 + 0.4 * rain) * (side * (WIND.x * ear.rx + WIND.z * ear.rz) < 0 ? 1 : 0.7)
			)
		}
	}
}
