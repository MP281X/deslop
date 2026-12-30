// One pressure front moving through the Lagoon. Sample it along the wind,
// not once per plant or per fighter. Run in lagoon.wgsl reads the same strip.
import {Array, Number, Option, Predicate} from 'effect'

import type {Standing} from '#hands/subject.ts'
import type {WireEvent} from '#rules/frame.ts'
import {clamp, f32, forRange, lerp} from '#rules/math.ts'
import {WIND, WIND_UNIT, gustAt} from '#rules/weather.ts'
import {HZ} from '#rules/wire.ts'

const RATE = 6
const COUNT = 8
const STRIP = COUNT * 8

const EMPTY = new Float32Array(STRIP + 64 + 4)
export type Focus = {readonly seconds: number; readonly x: number; readonly z: number}

export class Environment {
	// Each contact is a position and birth time, then travel direction,
	// impulse and whether the sole is still wet. No independent spray queue.
	readonly words = new Float32Array(EMPTY)
	readonly contacts = Array.makeBy(COUNT, i => this.words.subarray(i * 8, i * 8 + 8))
	private wet = new WeakMap<Standing['body'], number>()
	private since = -Infinity
	private calm = false
	private x = 0
	private z = 0
	time = 0
	reset = false

	wind(x: number, z: number, delay = 0) {
		const at = clamp(
			32 - RATE * (delay + (x * WIND_UNIT.x + z * WIND_UNIT.z - f32(this.words, STRIP + 67)) / WIND.speed),
			0,
			62.999
		)
		const i = Math.floor(at)
		return lerp(f32(this.words, STRIP + i), f32(this.words, STRIP + Number.increment(i)), at - i)
	}

	step(
		time: number,
		focus: Focus,
		standing: readonly Standing[],
		events: readonly WireEvent[],
		options: {readonly calm: boolean; readonly resumed: boolean; readonly wind?: number}
	) {
		this.reset = options.resumed || time - this.time > 0.5 || Math.hypot(focus.x - this.x, focus.z - this.z) > 2
		this.time = time
		this.x = focus.x
		this.z = focus.z
		if (this.reset || options.calm !== this.calm) {
			// A packet sent before waking can arrive after the first visible frame.
			this.since = focus.seconds
			this.calm = options.calm
			this.words.set(EMPTY)
			this.wet = new WeakMap()
		}
		if (this.calm) return
		forRange(0, 64, i => {
			const t = time + (i - 32) / RATE
			const front = 0.5 + 0.5 * Math.sin(t * 2.37 + 0.87 * Math.sin(t * 1.31))
			this.words[STRIP + i] =
				(options.wind ?? 1) * ((0.18 + 0.82 * gustAt(t)) * (0.12 + front * front) + 0.08 * Math.sin(t * 6.7))
		})
		this.words.set([1, RATE, RATE / WIND.speed, focus.x * WIND_UNIT.x + focus.z * WIND_UNIT.z], STRIP + 64)
		if (this.reset) return
		for (const event of events) this.contact(event, focus, standing)
	}

	private contact(event: WireEvent, focus: Focus, standing: readonly Standing[]) {
		// Dash events carry pelvis height, not a plant. Their moving soles
		// already push the water through the displayed pose.
		if (event.n !== 'step' && event.n !== 'land' && event.n !== 'jump') return
		const struck = event.tick / HZ
		const age = focus.seconds - struck
		if (struck <= this.since || age > 0.25 || Math.hypot(event.x - focus.x, event.z - focus.z) > 10) return
		const time = this.time - clamp(age)
		const one = Option.getOrUndefined(Array.findFirst(standing, item => item.body.slot === event.source))
		if (Predicate.isUndefined(one) || one.body.kind.glides) return
		if (event.y < one.body.land.water(event.x, event.z)) this.wet.set(one.body, time)
		const wet = time - (this.wet.get(one.body) ?? -Infinity) < 2
		const speed = Math.hypot(one.body.velocity.x, one.body.velocity.z)
		const dx = speed > 0.3 ? one.body.velocity.x / speed : Math.sin(one.body.yaw)
		const dz = speed > 0.3 ? one.body.velocity.z / speed : Math.cos(one.body.yaw)
		const power = clamp(event.power, event.n === 'step' ? 0.25 : 1, 1.8)
		this.words.copyWithin(8, 0, STRIP - 8)
		this.words.set([event.x, event.z, event.y, time, dx, dz, power, wet ? 1 : 0])
	}
}
