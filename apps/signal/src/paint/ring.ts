import {Array, Function, Option, Order, pipe} from 'effect'

import type {FightEffect, Kit, Picture} from './effect.ts'
import {Relief} from './floor.ts'
import {MARK, grain, ink} from './pen.ts'
import type {Pen} from './pen.ts'
import {DYE, VALUES} from './values.ts'

// The ground of a boss is his health, seen: ink round him that draws in as he loses it. Colour soaks back in behind the
// edge, and he is always in its middle. A blow throws the whole of it the way it went; dead, colour spreads from him over
// all of it. Who tries again sees for a moment how small it was the last time.
import {ROSTER} from '#figure/roster.ts'
import {heroOf} from '#hands/subject.ts'
import type {Standing} from '#hands/subject.ts'
import type {Fighter} from '#rules/fighter.ts'
import type {KindName} from '#rules/kinds.ts'
import {clamp, forRange, larger, lerp, smaller, smooth} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

const RING = VALUES.ring
const MISSED = VALUES.ring.missed

function sizeAt(share: number) {
	return RING.least + (RING.whole - RING.least) * share ** RING.bend
}
// How fast it is thrown to be off by a metre at most.
function pull() {
	return (Math.E * 2) / VALUES.ring.lag
}

class Tide {
	readonly body: Fighter
	readonly shape: {hole: number; radius: number; readonly rim: number; wash: number; x: number; z: number}
	private dead = 0
	private from: number
	private jolt = 0
	low: number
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
		this.shape = {hole: 0, radius: 0, rim: ROSTER[one.body.kind.name].rim, wash: 0, x: one.at.x, z: one.at.z}
	}

	// False once all of it is colour again.
	step(one: Standing, blow: Vec, dt: number) {
		this.shrink(one, blow, dt)
		if (!one.body.dead) this.dead = 0
		else if (this.body.act.t > RING.falls || this.dead > 0) this.dead += dt
		this.follow(one, dt)
		this.opened = smaller(1, this.opened + dt / RING.opens)
		this.shape.radius = this.radius * (1 - (1 - this.opened) ** 2) + 0.01
		this.shape.wash = this.opened < 1 && !one.body.dead ? 0 : this.wash
		this.shape.hole = (this.radius + RING.clears) * clamp(this.dead / RING.restores) ** 1.5
		return this.dead < RING.restores
	}

	private shrink(one: Standing, blow: Vec, dt: number) {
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

// Broken strokes on the ground, where they were first seen.
class Missed {
	private readonly pen: Pen
	private readonly relief: Relief
	private readonly at = new Vec()
	private left = 0
	private radius = 0
	constructor(kit: Kit) {
		this.pen = kit.pen
		this.relief = new Relief(kit.floor)
	}
	begin(one: Standing, low: number) {
		if (low >= MISSED.under || one.left < MISSED.full) return
		this.relief.settle(this.at.put(one.at.x, one.at.y, one.at.z))
		this.left = MISSED.lasts
		this.radius = sizeAt(low)
	}
	draw(dt: number) {
		if (this.left <= 0) return
		this.left -= dt
		const gone = 1 - clamp(this.left / MISSED.fades)
		forRange(0, MISSED.dashes, nth => {
			this.pen.choose(ink(MARK.brush, DYE.ink, DYE.shade), grain(3, nth), MISSED.lift)
			this.pen.fade(gone)
			this.pen.lie()
			this.pen.strip(MISSED.points, (point, u, i) => {
				const angle = ((nth + u * MISSED.share) / MISSED.dashes) * 2 * Math.PI
				const strays = (grain(nth, i) - 0.5) * MISSED.wanders
				this.relief.lay(angle, this.radius + strays, 0.03, point)
				point.setTip(MISSED.width * Math.sin(Math.PI * lerp(0.08, 0.86, u)) + 0.001)
			})
		})
	}
}

export class Health implements FightEffect {
	private readonly blow = new Vec()
	private readonly missed: Missed
	// The boss last fought, and what he had left then.
	private last = Option.none<{readonly kind: KindName; readonly low: number}>()
	private tide = Option.none<Tide>()
	constructor(kit: Kit) {
		this.missed = new Missed(kit)
	}

	draw(frame: Picture) {
		this.missed.draw(frame.seconds)
	}

	state(frame: Picture) {
		const self = heroOf(frame.standing)
		this.tide = pipe(
			frame.standing,
			Array.filter(one => one.body.kind.role === 'boss'),
			Option.liftPredicate(Array.isArrayNonEmpty),
			Option.map(Array.min(Order.mapInput(Order.Number, (one: Standing) => this.farOf(one, self)))),
			Option.flatMap(one => this.turn(one, frame))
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
		for (const event of frame.calm ? [] : frame.events) {
			if (event.n === 'hit' && event.target === one.body.slot) this.blow.put(event.dx, 0, event.dz).unit()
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
			Option.filter(tide => {
				const goes = tide.step(one, this.blow, frame.seconds)
				this.remember(one, tide.low)
				return goes
			})
		)
	}

	// He has all of it again, as another body or as the same: how little it was is shown once.
	private remember(one: Standing, low: number) {
		const kind: KindName = one.body.kind.name
		pipe(
			this.last,
			Option.filter(last => last.kind === kind && low > last.low + 0.05),
			Option.map(last => {
				this.missed.begin(one, last.low)
			})
		)
		this.last = one.body.dead ? Option.none() : Option.some({kind, low})
	}
}
