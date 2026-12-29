// The server can shorten a flight after it has started. Match on the
// thrower and the original start as well as the seed: two friends may
// release the same variation. Never restart on a correction.
import {Array, Option, Predicate} from 'effect'

import {slewParam, stopSource} from './lifecycle.ts'
import type {VoiceTracker} from './lifecycle.ts'

import {WAVE_SPEED} from '#rules/crescent.ts'
import type {WireEvent} from '#rules/frame.ts'
import {clamp, larger} from '#rules/math.ts'

const DURATION = 0.36
const RISE = 0.06

export type Ear = {ex: number; ey: number; ez: number; ready: boolean; rx: number; ry: number; rz: number}

type FlightInit = {
	readonly audio: AudioContext
	readonly buffer: AudioBuffer
	readonly ear: Ear
	readonly event: WireEvent
	readonly late: number
	readonly onDone: () => void
	readonly to: AudioNode
	readonly tracker: VoiceTracker
}

class Flight {
	private readonly event: WireEvent
	private readonly start: number
	private readonly src: AudioBufferSourceNode
	private readonly gain: GainNode
	private readonly pan: StereoPannerNode
	private readonly release: () => void
	private end: number
	private gainValue = 0
	private lastFollow = -Infinity
	private panValue = 0
	private stopped = false
	constructor(init: FlightInit) {
		this.event = init.event
		this.start = init.audio.currentTime - init.late
		this.end = init.event.end
		this.src = init.audio.createBufferSource()
		this.gain = init.audio.createGain()
		this.pan = init.audio.createStereoPanner()
		this.src.buffer = init.buffer
		this.src.playbackRate.value = clamp(init.buffer.duration / DURATION, 0.7, 1.4)
		this.src.connect(this.gain)
		this.gain.connect(this.pan)
		this.pan.connect(init.to)
		this.release = init.tracker.track(this.src, [this.src, this.gain, this.pan], {onDone: init.onDone})
		this.follow(init.ear, init.audio.currentTime, 0)
		this.src.start(init.audio.currentTime, init.late)
		if (this.end < 8.9) this.stop(init.audio.currentTime)
	}
	private stop(now: number) {
		const at = larger(now, this.start + this.end / WAVE_SPEED)
		slewParam(this.gain.gain, 0, now, 0.012, at)
		stopSource(this.src, {onError: this.release, when: at + 0.08})
	}
	dispose() {
		this.stopped = true
		stopSource(this.src)
		this.release()
	}
	correct(event: WireEvent, now: number) {
		if (this.event.seed !== event.seed || Math.abs(this.event.t - event.t) > 0.001) return false
		if (event.end < this.end - 0.01) {
			this.end = event.end
			this.stopped = true
			this.stop(now)
		}
		return true
	}
	follow(ear: Ear, now: number, slew: number) {
		if (this.stopped || now > this.start + DURATION) return
		if (slew > 0 && now - this.lastFollow < 0.033) return
		this.lastFollow = now
		const travel = this.end * clamp((now - this.start - RISE) / (DURATION - RISE))
		const dx = this.event.x + Math.sin(this.event.yaw) * travel - ear.ex
		const dz = this.event.z + Math.cos(this.event.yaw) * travel - ear.ez
		const distance = Math.hypot(dx, this.event.y - ear.ey, dz)
		const side = dx * ear.rx + dz * ear.rz
		const ahead = dx * ear.rz - dz * ear.rx
		const pan = clamp(side / larger(1.8, distance * 0.72), -0.85, 0.85)
		const sign = side < 0 ? -1 : 1
		const position = ear.ready && ahead < Math.abs(side) * 1.1 ? sign * larger(Math.abs(pan), 0.7) : pan
		const gain = larger(0.8, 1 / (1 + larger(0, distance - 2.4) * 0.13))
		if (slew === 0) {
			this.gainValue = gain
			this.panValue = position
			this.gain.gain.value = gain
			this.pan.pan.value = position
		} else {
			this.slew(gain, position, now, slew)
		}
	}
	private slew(gain: number, position: number, now: number, slew: number) {
		if (Math.abs(position - this.panValue) >= 0.01) {
			this.panValue = position
			slewParam(this.pan.pan, position, now, slew)
		}
		const endAt = this.start + this.end / WAVE_SPEED
		if (now < endAt && Math.abs(gain - this.gainValue) >= 0.01) {
			this.gainValue = gain
			slewParam(this.gain.gain, gain, now, slew)
			if (this.end < 8.9) this.gain.gain.setTargetAtTime(0, endAt, 0.012)
		}
	}
}
export class Flights {
	private readonly flying = Array.empty<Option.Option<Flight>>()
	clear() {
		for (const slot of this.flying) {
			if (Predicate.isNotUndefined(slot)) {
				Option.map(slot, flight => {
					flight.dispose()
				})
			}
		}
		this.flying.length = 0
	}
	hear(options: {
		readonly audio: AudioContext
		readonly buffer: () => Option.Option<AudioBuffer>
		readonly ear: Ear
		readonly event: WireEvent
		readonly seconds: number
		readonly to: AudioNode
		readonly tracker: VoiceTracker
	}) {
		const slot = options.event.source
		const existing = this.flying[slot] ?? Option.none<Flight>()
		if (Option.exists(existing, flight => flight.correct(options.event, options.audio.currentTime))) return
		const late = larger(0, options.seconds - options.event.t / 1000)
		if (late >= DURATION || late > options.event.end / WAVE_SPEED + 0.08) return
		Option.map(options.buffer(), sample => {
			Option.map(existing, previous => {
				previous.dispose()
			})
			const created = new Flight({
				audio: options.audio,
				buffer: sample,
				ear: options.ear,
				event: options.event,
				late,
				onDone: () => {
					if (Option.contains(this.flying[slot] ?? Option.none<Flight>(), created)) {
						this.flying[slot] = Option.none()
					}
				},
				to: options.to,
				tracker: options.tracker
			})
			this.flying[slot] = Option.some(created)
		})
	}
	follow(ear: Ear, now: number) {
		for (const slot of this.flying) {
			if (Predicate.isNotUndefined(slot)) {
				Option.map(slot, flight => {
					flight.follow(ear, now, 0.03)
				})
			}
		}
	}
}
