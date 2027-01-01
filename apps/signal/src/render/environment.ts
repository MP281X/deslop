// One pressure front moving through the Lagoon. Sample it along the wind,
// not once per plant or per fighter. The land's shaders read the same strip.
import {Array, Function, Number, Option, Predicate, Struct} from 'effect'

import {shared} from './words.ts'

import type {Standing} from '#hands/subject.ts'
import type {EventName} from '#rules/events.ts'
import type {WireEvent} from '#rules/frame.ts'
import {clamp, f32, forRange, lerp} from '#rules/math.ts'
import {WIND, WIND_UNIT, gustAt} from '#rules/weather.ts'
import {HZ} from '#rules/wire.ts'

const RATE = 6
const COUNT = 8

// How hard each way to tread presses dry ground at least, and how far it throws water.
const TREADS: Partial<Record<EventName, Tread>> = {
	jump: {least: 1, splash: Function.constant(1.5)},
	land: {least: 1, splash: power => clamp(1.25 + power, 1.55, 2.7)},
	step: {least: 0.25, splash: (_, speed) => clamp(0.42 + speed * 0.115, 0.42, 1.36)}
}
const HEARD: readonly EventName[] = ['cut', 'heavy', ...Struct.keys(TREADS)]
type Tread = {readonly least: number; readonly splash: (power: number, speed: number) => number}

// Where a foot or a blade met the ground: x z y and when, then which way, how hard and whether it is wet.
export const STEP = shared('Step', {at: 'vec4f', push: 'vec4f'})
export const AIR = shared('Air', {
	front: ['vec4f', 16],
	heels: [STEP, COUNT],
	// 0 under reduced motion.
	moves: 'f32',
	// Metres along the wind of the middle of the strip, readings a metre and readings a second.
	origin: 'f32',
	pace: 'f32',
	rate: 'f32',
	// The water over each heel.
	surface: ['vec4f', COUNT / 4]
})
// How near a blade or a hook has to come to the ground to stir what the rain left there.
const GRAZES = 0.12
const EMPTY = new Float32Array(AIR.words)
export type Focus = {readonly seconds: number; readonly x: number; readonly z: number}

function stirs(body: Standing['body'], at: {readonly x: number; readonly y: number; readonly z: number}) {
	const water = body.land.water(at.x, at.z)
	const ground = body.land.ground(at.x, at.z)
	return at.y < (ground < water ? water : ground + GRAZES)
}

export class Environment {
	readonly words = new Float32Array(AIR.words)
	private readonly run = AIR.open(this.words)
	// The newest first. No independent spray queue.
	readonly contacts = Array.makeBy(COUNT, i =>
		this.run.heels.subarray(i * STEP.words, Number.increment(i) * STEP.words)
	)
	// Whose hook is under water: it splashes once, going in.
	private readonly dipped = new WeakSet<Standing['body']>()
	private lastSweep = new WeakMap<Standing['body'], number>()
	private wet = new WeakMap<Standing['body'], number>()
	private since = -Infinity
	private calm = false
	private x = 0
	private z = 0
	time = 0
	reset = false

	wind(x: number, z: number, delay = 0) {
		const at = clamp(
			32 - RATE * (delay + (x * WIND_UNIT.x + z * WIND_UNIT.z - f32(this.run.origin, 0)) / WIND.speed),
			0,
			62.999
		)
		const i = Math.floor(at)
		return lerp(f32(this.run.front, i), f32(this.run.front, Number.increment(i)), at - i)
	}

	step(
		focus: Focus,
		standing: readonly Standing[],
		events: readonly WireEvent[],
		options: {readonly calm: boolean; readonly resumed: boolean; readonly time: number; readonly wind: number}
	) {
		this.reset = options.resumed || options.time - this.time > 0.5 || Math.hypot(focus.x - this.x, focus.z - this.z) > 2
		this.time = options.time
		this.x = focus.x
		this.z = focus.z
		if (this.reset || options.calm !== this.calm) {
			// A packet sent before waking can arrive after the first visible frame.
			this.since = focus.seconds
			this.calm = options.calm
			this.words.set(EMPTY)
			this.wet = new WeakMap()
			this.lastSweep = new WeakMap()
		}
		if (this.calm) return
		forRange(0, 64, i => {
			const t = options.time + (i - 32) / RATE
			const front = 0.5 + 0.5 * Math.sin(t * 2.37 + 0.87 * Math.sin(t * 1.31))
			this.run.front[i] = options.wind * ((0.18 + 0.82 * gustAt(t)) * (0.12 + front * front) + 0.08 * Math.sin(t * 6.7))
		})
		this.run.moves.set([1])
		this.run.origin.set([focus.x * WIND_UNIT.x + focus.z * WIND_UNIT.z])
		this.run.pace.set([RATE / WIND.speed])
		this.run.rate.set([RATE])
		if (this.reset) return
		for (const event of events) this.contact(event, focus, standing)
		for (const one of standing) this.sweep(one.body, focus)
	}

	// The end of his rope goes into the water, or down where a puddle may lie, once for every throw.
	dips(body: Standing['body'], end: Option.Option<{readonly x: number; readonly y: number; readonly z: number}>) {
		const under = Option.filter(end, at => stirs(body, at))
		if (Option.isNone(under)) {
			this.dipped.delete(body)
		} else if (!this.calm && !this.reset && !this.dipped.has(body)) {
			this.dipped.add(body)
			const velocity = {x: under.value.x - body.place.x, z: under.value.z - body.place.z}
			this.plant(body, under.value, {boots: false, power: 1.75, time: this.time, velocity})
		}
	}

	private sweep(body: Standing['body'], focus: Focus) {
		if (body.kind.glides || this.time - (this.lastSweep.get(body) ?? -Infinity) < 0.075) return
		if (Math.hypot(body.place.x - focus.x, body.place.z - focus.z) > 10) return
		// The cut announcement can precede the tip reaching the water.
		if (body.fast > 0) {
			const tip: Standing['body']['blade']['tip'] = body.blade.tip
			if (stirs(body, tip)) {
				this.lastSweep.set(body, this.time)
				this.plant(body, tip, {boots: false, power: 1.3 + body.fast, time: this.time, velocity: body.blade.tipSpeed})
				return
			}
		}
		if (!body.act.def.dash || body.alt >= body.waterDepth) return
		this.lastSweep.set(body, this.time)
		this.plant(
			body,
			{x: body.place.x, y: body.place.y + body.alt, z: body.place.z},
			{boots: true, power: 1.45, time: this.time, velocity: body.velocity}
		)
	}

	private cut(body: Standing['body'], event: WireEvent, time: number) {
		// A low tip throws water directly. A high cut while wading kicks a
		// fan off the leading foot, not out of the air at the sword tip.
		const low = stirs(body, event)
		const x = low ? event.x : body.place.x + 0.36 * Math.sin(body.yaw)
		const z = low ? event.z : body.place.z + 0.36 * Math.cos(body.yaw)
		const y = low ? event.y : body.place.y + body.alt
		if (!low && y >= body.land.water(x, z)) return
		this.lastSweep.set(body, time)
		this.plant(
			body,
			{x, y, z},
			{boots: !low, power: event.n === 'heavy' ? 2.4 : 1.75, time, velocity: {x: event.dx, z: event.dz}}
		)
	}

	private contact(event: WireEvent, focus: Focus, standing: readonly Standing[]) {
		if (!Array.contains(HEARD, event.n)) return
		const struck = event.tick / HZ
		const age = focus.seconds - struck
		if (struck <= this.since || age > 0.25 || Math.hypot(event.x - focus.x, event.z - focus.z) > 10) return
		const time = this.time - clamp(age)
		const one = Option.getOrUndefined(Array.findFirst(standing, item => item.body.slot === event.source))
		if (Predicate.isUndefined(one) || one.body.kind.glides) return
		const body: Standing['body'] = one.body
		const tread = TREADS[event.n]
		if (Predicate.isUndefined(tread)) {
			this.cut(body, event, time)
			return
		}
		const power =
			event.y < body.land.water(event.x, event.z)
				? tread.splash(event.power, Math.hypot(body.velocity.x, body.velocity.z))
				: clamp(event.power, tread.least, 1.8)
		this.plant(body, event, {boots: true, power, time, velocity: body.velocity})
	}

	private plant(
		body: Standing['body'],
		at: {readonly x: number; readonly y: number; readonly z: number},
		push: {
			// Whether his own boots are in it, or only his blade or his hook.
			readonly boots: boolean
			readonly power: number
			readonly time: number
			readonly velocity: {readonly x: number; readonly z: number}
		}
	) {
		const water = body.land.water(at.x, at.z)
		const depth = water - at.y
		if (depth > 0 && push.boots) this.wet.set(body, push.time)
		const wet = depth > 0 || (push.boots && push.time - (this.wet.get(body) ?? -Infinity) < 2)
		const speed = Math.hypot(push.velocity.x, push.velocity.z)
		const dx = speed > 0.3 ? push.velocity.x / speed : Math.sin(body.yaw)
		const dz = speed > 0.3 ? push.velocity.z / speed : Math.cos(body.yaw)
		this.run.heels.copyWithin(STEP.words, 0)
		this.run.surface.copyWithin(1, 0)
		this.run.surface[0] = water
		this.run.heels.set([
			at.x,
			at.z,
			at.y,
			push.time,
			dx,
			dz,
			depth > 0 ? push.power * (0.72 + 0.65 * clamp(depth / 0.65)) : push.power,
			wet ? 1 : 0
		])
	}
}
