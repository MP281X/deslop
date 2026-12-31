// The ground of a boss is his health, seen: ink round him that draws in as he loses it. Colour soaks back in behind the
// edge, and he is always in its middle. A blow throws the whole of it the way it went; dead, it closes over him.
import {Array, Function, Option, Order, pipe} from 'effect'

import type {FightEffect, Picture} from './effect.ts'
import {VALUES} from './values.ts'

import type {Standing} from '#hands/subject.ts'
import type {Fighter} from '#rules/fighter.ts'
import {clamp, larger, smaller, smooth} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

const RING = VALUES.ring

function sizeAt(share: number) {
	return RING.least + (RING.whole - RING.least) * share ** RING.bend
}
// How fast it is thrown to be off by a metre at most.
function pull() {
	return (Math.E * 2) / VALUES.ring.lag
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
	private took = VALUES.ring.time.small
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
		else if (this.body.act.t > RING.falls || this.dead > 0) this.close(dt)
		this.follow(one, dt)
		this.opened = smaller(1, this.opened + dt / RING.opens)
		this.shape.radius = this.radius * (1 - (1 - this.opened) ** 2) + 0.01
		this.shape.wash = this.opened < 1 && !one.body.dead ? 0 : this.wash
		return this.dead < RING.closes + RING.soaks
	}

	private shrink(one: Standing, blow: Vec, dt: number) {
		this.dead = 0
		if (one.left > this.low + 0.05) this.heal(one.left)
		if (one.left < this.low - 1e-6) this.lose(this.low - one.left, blow)
		this.since += dt
		const to = sizeAt(this.low)
		const u = smaller(1, this.since / (this.took + RING.settles))
		const flinch = RING.flinch * this.jolt * Math.sin(Math.PI * Math.sqrt(u)) ** 2
		this.radius = larger(
			VALUES.ring.least - 0.6,
			this.from + (to - this.from) * smooth(this.since, 0, this.took) - flinch
		)
		this.wash = larger(0, this.wet + (to - this.wet) * smooth(this.since, 0, this.took + RING.time.wet) - this.radius)
	}

	// Nobody was there for a while, and he has all of it again.
	private heal(left: number) {
		this.low = left
		this.from = this.radius
		this.wet = this.radius
		this.since = 0
		this.jolt = 0
		this.took = VALUES.ring.opens
	}

	private lose(lost: number, blow: Vec) {
		this.jolt = blow.length() > 0 ? smaller(RING.jolt.most, RING.jolt.least + RING.jolt.each * lost) : 0
		this.way.add(blow, this.jolt * pull())
		const speed = this.way.length()
		if (speed > RING.thrown * pull()) this.way.scale((RING.thrown * pull()) / speed)
		this.took = lost > RING.time.over ? VALUES.ring.time.big : VALUES.ring.time.small
		this.from = this.radius
		this.wet = this.radius + this.wash
		this.since = 0
		this.low -= lost
	}

	// The edge walks in to him, slow, then quicker, and colour soaks in behind it.
	private close(dt: number) {
		if (this.dead === 0) this.had = {radius: this.radius, wash: this.wash}
		this.dead += dt
		const dries = 1 - smooth(this.dead, RING.closes, RING.closes + RING.soaks)
		this.radius = this.had.radius * (1 - clamp(this.dead / RING.closes) ** 1.9) + 0.01
		this.wash = (this.had.wash + (RING.wash - this.had.wash) * smooth(this.dead, 0, 0.4)) * dries + 0.03
	}

	// Critically damped and solved exactly: the same path at 30 pictures a second as at 120.
	private follow(one: Standing, dt: number) {
		const rate = 2 / VALUES.ring.lag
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
		const out = far - larger(0, this.radius - VALUES.ring.keeps)
		if (out <= 0 || this.dead > 0) return
		this.shape.x += (x * out) / far
		this.shape.z += (z * out) / far
	}
}

export class Health implements FightEffect {
	private readonly blow = new Vec()
	private tide = Option.none<Tide>()

	state(frame: Picture) {
		const self = Array.findFirst(frame.standing, one => one.nth === 0)
		this.tide = pipe(
			frame.standing,
			Array.filter(one => VALUES.bodies[one.body.kind.name].boss),
			Array.map(one => ({far: this.farOf(one, self), one})),
			Option.liftPredicate(Array.isArrayNonEmpty),
			Option.map(Array.min(Order.mapInput(Order.Number, boss => boss.far))),
			Option.flatMap(boss => this.turn(boss.one, frame))
		)
		return Option.match(this.tide, {onNone: () => ({}), onSome: tide => ({zone: tide.shape})})
	}

	// The boss who plays here fights comes first, then the nearest. A dead one keeps it until it has closed over him.
	private farOf(one: Standing, self: Option.Option<Standing>) {
		const isHis = Option.exists(this.tide, tide => tide.body === one.body)
		if (one.body.dead) return isHis ? -Infinity : Infinity
		return Option.match(self, {
			onNone: Function.constant(0),
			onSome: by => {
				if (by.body.foe === one.body) return -100
				return Math.hypot(one.at.x - by.at.x, one.at.z - by.at.z) - (isHis ? RING.kept : 0)
			}
		})
	}

	private turn(one: Standing, frame: Picture) {
		this.blow.put(0, 0, 0)
		if (!frame.calm) {
			for (const event of frame.events) {
				if (event.n === 'hit' && event.target === one.body.slot) this.blow.put(event.dx, 0, event.dz).unit()
			}
		}
		return pipe(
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
