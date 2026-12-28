// The ground of a boss is his health, seen: ink round him that draws in as he loses it. Colour soaks back in behind the
// edge, and he is always in its middle. A blow throws the whole of it the way it went; dead, it closes over him.
import {Array, Option, pipe} from 'effect'

import type {Picture} from './effects.ts'

import type {Standing} from '#hands/subject.ts'
import type {Fighter} from '#rules/fighter.ts'
import {clamp, larger, smaller, smooth} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

// Metres round him while he is whole, and of the last blow.
const WHOLE = 11
const LEAST = 5
// The first blows take the most.
const BEND = 1.3
// Seconds: until the edge is there after a blow, and after one of over a fifth of his life; until colour is; the way it
// is behind him; until it has opened, closed over him, and dried.
const TIME = 0.4
const LAG = 0.3
const OPENS = 1.1
const CLOSES = 1.5
const SOAKS = 0.5
// He never stands nearer to the edge.
const KEEPS = 1.5
// Dead, he has to lie first.
const FALLS = 1.05
const PULL = (Math.E * 2) / LAG

function sizeAt(share: number) {
	return LEAST + (WHOLE - LEAST) * share ** BEND
}

class Tide {
	readonly body: Fighter
	readonly shape = {radius: 0, wash: 0, x: 0, z: 0}
	private dead = 0
	private from: number
	private had = {radius: 0, wash: 0}
	private jolt = 0
	private low: number
	private opened = 0
	private radius: number
	private since = 9
	private took = TIME
	private wash = 0
	private readonly way = new Vec()
	private wet: number

	constructor(one: Standing) {
		this.body = one.body
		this.low = one.left
		this.radius = sizeAt(one.left)
		this.from = this.radius
		this.wet = this.radius
		this.shape.x = one.at.x
		this.shape.z = one.at.z
	}

	// False once all of it is colour again.
	step(one: Standing, blow: Vec, dt: number) {
		if (!one.body.dead) this.shrink(one, blow, dt)
		else if (this.body.act.t > FALLS || this.dead > 0) this.close(dt)
		this.follow(one, dt)
		this.opened = smaller(1, this.opened + dt / OPENS)
		this.shape.radius = this.radius * (1 - (1 - this.opened) ** 2) + 0.01
		this.shape.wash = this.opened < 1 && !one.body.dead ? 0 : this.wash
		return this.dead < CLOSES + SOAKS
	}

	private shrink(one: Standing, blow: Vec, dt: number) {
		this.dead = 0
		if (one.left > this.low + 0.05) this.heal(one.left)
		if (one.left < this.low - 1e-6) this.lose(this.low - one.left, blow)
		this.since += dt
		const to = sizeAt(this.low)
		const u = smaller(1, this.since / (this.took + 0.15))
		const flinch = 0.6 * this.jolt * Math.sin(Math.PI * Math.sqrt(u)) ** 2
		this.radius = larger(LEAST - 0.6, this.from + (to - this.from) * smooth(this.since, 0, this.took) - flinch)
		this.wash = larger(0, this.wet + (to - this.wet) * smooth(this.since, 0, this.took + 0.55) - this.radius)
	}

	// Nobody was there for a while, and he has all of it again.
	private heal(left: number) {
		this.low = left
		this.from = this.radius
		this.wet = this.radius
		this.since = 0
		this.jolt = 0
		this.took = OPENS
	}

	private lose(lost: number, blow: Vec) {
		this.jolt = blow.length() > 0 ? smaller(1.4, 0.45 + 4 * lost) : 0
		this.way.add(blow, this.jolt * PULL)
		const speed = this.way.length()
		if (speed > 1.8 * PULL) this.way.scale((1.8 * PULL) / speed)
		this.took = lost > 0.2 ? 0.5 : TIME
		this.from = this.radius
		this.wet = this.radius + this.wash
		this.since = 0
		this.low -= lost
	}

	// The edge walks in to him, slow, then quicker, and colour soaks in behind it.
	private close(dt: number) {
		if (this.dead === 0) this.had = {radius: this.radius, wash: this.wash}
		this.dead += dt
		const dries = 1 - smooth(this.dead, CLOSES, CLOSES + SOAKS)
		this.radius = this.had.radius * (1 - clamp(this.dead / CLOSES) ** 1.9) + 0.01
		this.wash = (this.had.wash + (1.5 - this.had.wash) * smooth(this.dead, 0, 0.4)) * dries + 0.03
	}

	// Critically damped and solved exactly: the same path at 30 pictures a second as at 120.
	private follow(one: Standing, dt: number) {
		const rate = 2 / LAG
		const fades = Math.exp(-rate * dt)
		for (const axis of ['x', 'z'] as const) {
			const off = this.shape[axis] - one.at[axis]
			const runs = (this.way[axis] + rate * off) * dt
			this.way[axis] = (this.way[axis] - rate * runs) * fades
			this.shape[axis] = one.at[axis] + (off + runs) * fades
		}
		const x = one.at.x - this.shape.x
		const z = one.at.z - this.shape.z
		const far = Math.hypot(x, z)
		const out = far - larger(0, this.radius - KEEPS)
		if (out <= 0 || this.dead > 0) return
		this.shape.x += (x * out) / far
		this.shape.z += (z * out) / far
	}
}

export class Shore {
	private readonly blow = new Vec()
	private tide = Option.none<Tide>()

	step(frame: Picture) {
		pipe(
			frame.standing,
			Array.findFirst(one => one.body.rig.build.weapon.gate && one.ink === 0),
			Option.match({
				onNone: () => {
					this.tide = Option.none()
				},
				onSome: one => {
					this.turn(one, frame)
				}
			})
		)
		return pipe(
			this.tide,
			Option.map(tide => ({zone: tide.shape})),
			Option.getOrElse(() => ({}))
		)
	}

	private turn(one: Standing, frame: Picture) {
		this.blow.put(0, 0, 0)
		if (!frame.calm) {
			for (const event of frame.events) {
				if (event.n === 'hit' && event.target === one.body.slot) this.blow.put(event.dx, 0, event.dz).unit()
			}
		}
		this.tide = pipe(
			this.tide,
			Option.filter(tide => tide.body === one.body),
			Option.orElse(() =>
				pipe(
					one,
					Option.liftPredicate(standing => !standing.body.dead),
					Option.map(standing => new Tide(standing))
				)
			),
			Option.filter(tide => tide.step(one, this.blow, frame.seconds))
		)
	}
}
