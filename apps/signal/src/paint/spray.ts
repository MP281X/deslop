// Hand-drawn surface feedback puffs: shallow-water wake spray, rain splash puffs, and sand/earth dust.
import {Array, Number, Option, Predicate} from 'effect'

import type {Picture} from './effects.ts'
import {DYE, MARK, grain, ink} from './pen.ts'
import type {Pen} from './pen.ts'

import type {Standing} from '#hands/subject.ts'
import type {Fighter} from '#rules/fighter.ts'
import type {WireEvent} from '#rules/frame.ts'
import {clamp, forRange, larger, smaller} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

const MOST = 72
const KIND = {dust: 2, splash: 1, wake: 0} as const

type BurstSpec = {readonly base: number; readonly kind: number; readonly power: number}

function burstFor(body: Fighter, event: WireEvent) {
	const heavy = event.n === 'land' || event.n === 'jump'
	if (body.waterDepth > 0.04) {
		return Option.some<BurstSpec>({base: heavy ? 7 : 4, kind: KIND.wake, power: larger(0.7, event.power)})
	}
	const loud = event.n === 'land' || event.n === 'dash'
	if (body.wetness > 0.3 || body.slickness > 0.3) {
		return Option.some<BurstSpec>({base: loud ? 5 : 3, kind: KIND.splash, power: larger(0.65, event.power)})
	}
	if (body.surface === 'sand' || body.surface === 'earth') {
		return Option.some<BurstSpec>({base: loud ? 6 : 3, kind: KIND.dust, power: larger(0.6, event.power)})
	}
	return Option.none<BurstSpec>()
}

class Puff {
	readonly at = new Vec()
	readonly way = new Vec()
	born = -Infinity
	kind: number = KIND.wake
	life = 0
	seed = 0

	reset(
		at: Vec,
		way: Vec,
		options: {readonly born: number; readonly kind: number; readonly life: number; readonly seed: number}
	) {
		this.born = options.born
		this.kind = options.kind
		this.life = options.life
		this.seed = options.seed
		this.at.set(at)
		this.way.set(way)
	}
}

export class Spray {
	private readonly all = Array.makeBy(MOST, () => new Puff())
	private readonly at = new Vec()
	private count = 0
	private readonly owed = new WeakMap<Fighter, number>()
	private readonly pen: Pen
	private readonly spot = new Vec()
	private readonly way = new Vec()

	constructor(pen: Pen) {
		this.pen = pen
	}

	private emit(at: Vec, way: Vec, wall: number, options: {readonly kind: number; readonly life: number}) {
		const slot = this.count % MOST
		this.count = Number.increment(this.count)
		this.all[slot]?.reset(at, way, {born: wall, kind: options.kind, life: options.life, seed: grain(0.53, this.count)})
	}

	private burst(
		origin: Vec,
		wall: number,
		options: {readonly count: number; readonly kind: number; readonly power: number}
	) {
		forRange(0, options.count, nth => {
			const seed = this.count + nth * 0.41
			const angle = grain(seed, 1) * Math.PI * 2
			const speed = (0.55 + 1.15 * grain(seed, 2)) * clamp(options.power, 0.5, 1.5)
			const up = options.kind === KIND.dust ? 0.35 + 0.55 * grain(seed, 3) : 0.9 + 1.2 * grain(seed, 3)
			this.spot.put(
				origin.x + Math.sin(angle) * 0.12,
				origin.y + (options.kind === KIND.dust ? 0.04 : 0.07),
				origin.z + Math.cos(angle) * 0.12
			)
			this.way.put(Math.sin(angle) * speed, up, Math.cos(angle) * speed)
			this.emit(this.spot, this.way, wall, {
				kind: options.kind,
				life: (options.kind === KIND.dust ? 0.36 : 0.28) + 0.18 * grain(seed, 4)
			})
		})
	}

	hear(event: WireEvent, frame: Picture) {
		if (event.n !== 'step' && event.n !== 'land' && event.n !== 'jump' && event.n !== 'dash') return
		const found = Option.getOrUndefined(Array.findFirst(frame.standing, item => item.body.slot === event.source))
		if (Predicate.isUndefined(found) || found.body.dead || found.body.kind.glides) return
		Option.map(burstFor(found.body, event), spec => {
			const scale = frame.calm ? 0.45 : 1
			const origin = this.at.put(event.x, found.at.y + found.body.waterDepth, event.z)
			this.burst(origin, frame.wall, {
				count: larger(1, Number.round(spec.base * scale, 0)),
				kind: spec.kind,
				power: spec.power
			})
		})
	}

	// Continuous shallow-water wake spray and wet-pivot splash puffs while moving.
	shed(one: Standing, wall: number, seconds: number, options: {readonly calm: boolean}) {
		if (one.body.dead || one.body.alt > 0.04 || one.body.kind.glides) return
		const speed = Math.hypot(one.body.velocity.x, one.body.velocity.z)
		if (speed < 1.2) return
		const wading = one.body.waterDepth > 0.04
		const wetPivot =
			!wading &&
			(one.body.wetness > 0.3 || one.body.slickness > 0.3) &&
			Math.hypot(one.body.felt.x, one.body.felt.z) > 22 &&
			speed > 2.4
		if (!wading && !wetPivot) return
		const each = 1 / ((wading ? 10 + speed * 2.2 : 12) * (options.calm ? 0.45 : 1))
		const due = smaller((this.owed.get(one.body) ?? 0) + seconds, 0.14)
		const many = Math.floor(due / each)
		this.owed.set(one.body, due - many * each)
		if (many === 0) return
		const fx = one.body.velocity.x / speed
		const fz = one.body.velocity.z / speed
		const footY = one.at.y + (wading ? one.body.waterDepth : 0.05)
		forRange(0, many, nth => {
			const seed = this.count + nth * 0.37
			const side = (this.count % 2 === 0 ? 1 : -1) * (0.2 + 0.18 * grain(seed, 1))
			const back = 0.25 + 0.35 * grain(seed, 2)
			const spray = (0.6 + 0.7 * grain(seed, 3)) * clamp(speed / 6, 0.4, 1.3)
			this.spot.put(one.at.x - fx * 0.12 + fz * side, footY, one.at.z - fz * 0.12 - fx * side)
			this.way.put(
				(-fx * back + fz * side * 2.2) * spray,
				0.75 + 0.9 * grain(seed, 4),
				(-fz * back - fx * side * 2.2) * spray
			)
			this.emit(this.spot, this.way, wall, {kind: wading ? KIND.wake : KIND.splash, life: 0.24 + 0.16 * grain(seed, 5)})
		})
	}

	draw(wall: number) {
		for (const puff of this.all) {
			const t = wall - puff.born
			if (Number.between(t, {maximum: puff.life, minimum: 0})) this.paint(puff, t)
		}
	}

	private paint(puff: Puff, t: number) {
		const u = t / puff.life
		const drag = puff.kind === KIND.dust ? 0.55 : 0.32
		const gravity = puff.kind === KIND.dust ? 1.1 : 5.2
		const move = t * (1 - drag * u)
		this.at.put(
			puff.at.x + puff.way.x * move,
			puff.at.y + puff.way.y * t - 0.5 * gravity * t * t,
			puff.at.z + puff.way.z * move
		)
		if (this.at.distance(this.pen.eye) > 24) return
		const dustDye = puff.seed > 0.5 ? DYE.paper : DYE.shade
		const dye = puff.kind === KIND.dust ? dustDye : DYE.white
		const mark = puff.kind === KIND.dust ? MARK.brush : MARK.line
		const length = (puff.kind === KIND.dust ? 0.08 : 0.065) * (1 - 0.45 * u)
		const width = (puff.kind === KIND.dust ? 0.022 : 0.008) * (1 - 0.65 * u)
		const speed = larger(0.05, Math.hypot(puff.way.x, puff.way.y - gravity * t, puff.way.z))
		this.spot.put(puff.way.x / speed, (puff.way.y - gravity * t) / speed, puff.way.z / speed)
		this.pen.choose(ink(mark, dye, DYE.paper), puff.seed, 1.2, 0.12)
		this.pen.dart(this.at, this.spot, length, width, 0.4, 0.18 + 0.65 * u)
	}
}
