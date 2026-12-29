// The same wind and rain as the street. The two sides of each loop
// run at slightly different speeds.
import {MutableHashMap, Option, Predicate, pipe} from 'effect'

import type {Bank} from './bank.ts'
import type {Ear} from './flight.ts'
import {slewParam, stopSource} from './lifecycle.ts'
import type {VoiceTracker} from './lifecycle.ts'
import type {WeatherKind} from './rain.ts'

import type {Biome} from '#render/biome.ts'
import {hourOf} from '#render/hour.ts'
import {gustOf} from '#render/storm.ts'
import {smooth} from '#rules/math.ts'
import {WIND} from '#rules/weather.ts'

const LOOPS = ['leaf', 'stone', 'cloth'] as const
const SIDES = [-1, 1]
const QUIET = 0.004

type Loop = {
	readonly gain: GainNode
	level: number
	readonly release: () => void
	readonly src: AudioBufferSourceNode
	still: number
}

export class Weather {
	private readonly audio: AudioContext
	private readonly to: AudioNode
	private readonly bank: Bank
	private readonly tracker: VoiceTracker
	private readonly loops = MutableHashMap.empty<string, Loop>()
	private lastWindAt = -Infinity
	constructor(audio: AudioContext, to: AudioNode, bank: Bank, tracker: VoiceTracker) {
		this.audio = audio
		this.to = to
		this.bank = bank
		this.tracker = tracker
		for (const kind of LOOPS) bank.get(kind)
	}
	clear() {
		MutableHashMap.forEach(this.loops, loop => {
			stopSource(loop.src)
			loop.release()
		})
		MutableHashMap.clear(this.loops)
		this.lastWindAt = -Infinity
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
		const release = this.tracker.track(src, [src, gain, pan])
		src.start(this.audio.currentTime, side < 0 ? 0 : buffer.duration * 0.43)
		const loop: Loop = {gain, level: 0, release, src, still: this.audio.currentTime}
		MutableHashMap.set(this.loops, key, loop)
		return loop
	}
	private hold(name: WeatherKind, side: number, level: number) {
		const key = name + (side < 0 ? 'left' : 'right')
		const loop = pipe(
			this.loops,
			MutableHashMap.get(key),
			Option.orElse(() =>
				level < QUIET ? Option.none<Loop>() : Option.map(this.bank.get(name), buffer => this.start(key, buffer, side))
			),
			Option.getOrUndefined
		)
		if (Predicate.isUndefined(loop)) return
		const now: number = this.audio.currentTime
		if (Math.abs(level - loop.level) >= 0.004) {
			loop.level = level
			slewParam(loop.gain.gain, level, now, 0.09)
		}
		if (level >= QUIET) {
			loop.still = now
		} else if (now - loop.still > 1) {
			MutableHashMap.remove(this.loops, key)
			stopSource(loop.src, {onError: loop.release})
		}
	}

	step(t: number, ear: Ear, biome: Biome) {
		if (this.audio.state !== 'running') {
			this.lastWindAt = -Infinity
			return
		}
		const audioNow: number = this.audio.currentTime
		if (audioNow - this.lastWindAt >= 0.05) {
			this.lastWindAt = audioNow
			this.wind(t, ear, biome)
		}
	}
	private wind(t: number, ear: Ear, biome: Biome) {
		const rain = hourOf(t).rain
		const wet = smooth(rain, 0.02, 0.9)
		const puff = gustOf(t)
		for (const side of SIDES) {
			this.hold('orchard', side, 0.12 * biome.bloom)
			this.hold('hollow', side, 0.16 * biome.dust)
			this.hold('dusk', side, 0.08 * biome.fire)
			this.hold('surf', side, 0.22 * biome.spray + 0.065 * biome.water)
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
