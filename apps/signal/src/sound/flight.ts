// The server can shorten a flight after it has started. Match on the
// thrower and the original start as well as the seed: two friends may
// release the same variation. Never restart on a correction.
import {Array, Option, Predicate} from 'effect'

import {WAVE_SPEED} from '#rules/crescent.ts'
import type {WireEvent} from '#rules/frame.ts'
import {clamp, larger} from '#rules/math.ts'

const DURATION = 0.36
const RISE = 0.06

export type Ear = {ex: number; ey: number; ez: number; ready: boolean; rx: number; ry: number; rz: number}

class Flight {
	private readonly event: WireEvent
	private readonly start: number
	private readonly src: AudioBufferSourceNode
	private readonly gain: GainNode
	private readonly pan: StereoPannerNode
	private end: number
	private lastFollow = -Infinity
	private stopped = false
	constructor(event: WireEvent, audio: AudioContext, buffer: AudioBuffer, to: AudioNode, ear: Ear, late: number) {
		this.event = event
		this.start = audio.currentTime - late
		this.end = event.end
		this.src = audio.createBufferSource()
		this.gain = audio.createGain()
		this.pan = audio.createStereoPanner()
		this.src.buffer = buffer
		this.src.playbackRate.value = clamp(buffer.duration / DURATION, 0.7, 1.4)
		this.src.connect(this.gain)
		this.gain.connect(this.pan)
		this.pan.connect(to)
		this.follow(ear, audio.currentTime, 0)
		this.src.start(audio.currentTime, late)
		if (this.end < 8.9) this.stop(audio.currentTime)
	}
	private stop(now: number) {
		const at = larger(now, this.start + this.end / WAVE_SPEED)
		this.gain.gain.cancelScheduledValues(now)
		this.gain.gain.setTargetAtTime(0, at, 0.012)
		this.src.stop(at + 0.08)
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
			this.gain.gain.value = gain
			this.pan.pan.value = position
		} else {
			this.pan.pan.setTargetAtTime(position, now, slew)
			if (now < this.start + this.end / WAVE_SPEED) this.gain.gain.setTargetAtTime(gain, now, slew)
		}
	}
}
export class Flights {
	private readonly flying = Array.empty<Flight>()
	clear() {
		this.flying.length = 0
	}
	hear(
		event: WireEvent,
		seconds: number,
		ear: Ear,
		audio: AudioContext,
		to: AudioNode,
		buffer: () => Option.Option<AudioBuffer>
	) {
		if (this.flying[event.source]?.correct(event, audio.currentTime) === true) return
		const late = larger(0, seconds - event.t / 1000)
		if (late >= DURATION || late > event.end / WAVE_SPEED + 0.08) return
		Option.map(buffer(), sample => {
			this.flying[event.source] = new Flight(event, audio, sample, to, ear, late)
		})
	}
	follow(ear: Ear, now: number) {
		for (const flight of this.flying) if (Predicate.isNotUndefined(flight)) flight.follow(ear, now, 0.03)
	}
}
