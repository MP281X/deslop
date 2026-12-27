// A whole knight, played on one machine: a walker on the way, a duelist from the enemy's door on.
import {Array, Number, Option, Schema, Tuple, pipe} from 'effect'

import {Happening, LIFE} from './body.ts'
import type {Act, Body} from './body.ts'
import {Duelist} from './duelist.ts'
import {isWithin, signOf, wayTo} from './foe.ts'
import type {Foe} from './foe.ts'
import {clamp, damp, soft, wrap} from './math.ts'
import type {Place} from './place.ts'
import {isHole} from './threshold.ts'
import type {Timeline} from './timeline.ts'
import {DT} from './timings.ts'
import {Walker} from './walker.ts'
import type {Steer} from './walker.ts'

export type Command = typeof Command.Type
export const Command = Schema.Literals(['charge', 'cut', 'deflect', 'dodge', 'heavy', 'jump', 'tap'])

export type Order = {
	readonly isDown: boolean
	readonly name: Command
	// Right and back on the screen.
	readonly way: Option.Option<readonly [number, number]>
}

export class Hero {
	readonly duelist: Duelist
	readonly walker: Walker
	clock = 0
	// How far the picture has turned to the fight, from 0 to 1.
	focus = 0
	// How far somebody is on the way out of the fight, from 0 to 1.
	free = 0
	isFighting = false
	// Has walked away from this enemy.
	isWithdrawn = false

	private dx = 0
	private dz = 0
	private happenings: readonly Happening[] = []
	private isApproaching = false
	// A stroke that began outside is finished there; the next one waits for the fight.
	private isFinishing = false
	private next = Option.none<Command>()
	private readonly place: Place
	private retreat = 0
	private yaw = 0

	constructor(place: Place, id: number) {
		this.place = place
		this.duelist = new Duelist(place, id)
		this.walker = new Walker(place)
	}

	order(order: Order, foe: Foe) {
		if (order.name === 'charge') {
			this.duelist.isHolding = order.isDown
			this.walker.isCharging = order.isDown
			return
		}
		if (this.isFighting && order.isDown) {
			this.orderFight(order, foe)
			return
		}
		if (order.name === 'jump') this.walker.jump({isHeld: order.isDown})
		if (!order.isDown) return
		if (order.name === 'dodge') this.walker.dodge(order.way)
		if (order.name === 'cut' || order.name === 'tap' || order.name === 'heavy') {
			if (this.isFinishing) {
				this.next = Option.some(order.name)
				return
			}
			const isHeavy = order.name === 'heavy'
			this.happenings = pipe(
				this.walker.strike({isHeavy}),
				Option.map(arrives =>
					Happening.cases.Swung.make({
						arrives,
						at: [this.walker.x, this.walker.y, this.walker.z],
						by: this.duelist.id,
						isHeavy
					})
				),
				Option.match({onNone: () => this.happenings, onSome: one => [...this.happenings, one]})
			)
		}
	}

	private orderFight(order: Order, foe: Foe) {
		if (foe.kind === 'doorman' && order.name === 'jump') {
			this.duelist.ask('jump', Option.none())
			return
		}
		if (order.name === 'dodge' || order.name === 'jump') {
			this.duelist.ask(
				'dodge',
				Option.map(order.way, way => this.fromScreen(way[0], way[1]))
			)
			return
		}
		// A tap on a white sign turns the blade, for whoever the blade is coming to.
		const isMine = foe.target === this.duelist.id || isWithin(foe, this.duelist.id, this.duelist)
		if (
			order.name === 'deflect' ||
			(order.name === 'tap' && foe.kind === 'reaper' && isMine && Option.contains(signOf(foe), 'white'))
		) {
			this.duelist.ask('parry', Option.none())
			return
		}
		this.duelist.ask(order.name === 'heavy' ? 'heavy' : 'cut', Option.none())
	}

	private fromScreen(u: number, v: number) {
		const sin = Math.sin(this.walker.aim)
		const cos = Math.cos(this.walker.aim)
		return Tuple.make(u * cos + v * sin, v * cos - u * sin)
	}

	// Hot metal hurts, wherever it is met.
	private burn() {
		this.duelist.scald()
		if (this.duelist.hp <= 0) this.walker.isFatal = true
		const at = [this.walker.x, this.walker.y, this.walker.z] as const
		this.happenings = [
			...this.happenings,
			Happening.cases.Hurt.make({
				at: [at[0], at[1] + 1.05, at[2]],
				by: this.duelist.id,
				dx: this.walker.dx / 6.01,
				dz: this.walker.dz / 6.01,
				isCrushed: false
			})
		]
	}

	step(steer: Steer, timeline: Timeline) {
		const foe: Foe = timeline.foe
		this.clock += DT
		if (foe.action === 'fallen') this.isWithdrawn = false
		if (!this.isFighting) this.approach(steer, foe)
		const rate = this.isWithdrawn ? 12.4 : 5.64
		this.focus = damp(this.focus, this.isFighting ? 1 : 0, this.isFighting ? 4.7 : rate, DT)
		if (this.isFighting) {
			this.fight(steer, timeline)
		} else {
			this.walker.step(steer)
			if (Option.contains(this.walker.passage, 'burn')) this.burn()
			if (Option.contains(this.walker.passage, 'back') && this.duelist.hp <= 0) this.duelist.hp = LIFE
			this.dx = this.walker.dx
			this.dz = this.walker.dz
			this.yaw = this.walker.yaw
		}
		if (foe.kind === 'doorman') this.cross(foe)
	}

	private cross(foe: Foe) {
		const one = this.isFighting ? this.duelist : this.walker
		if (
			one.y < 1.13 &&
			isHole(foe.floor, one.x, one.z) &&
			!this.walker.isDown &&
			this.duelist.isStanding &&
			one.act.kind !== 'lost' &&
			one.act.kind !== 'dodge'
		) {
			if (this.isFighting) this.leave()
			this.duelist.hp = Number.max(1, this.duelist.hp - 8)
			this.walker.plunge()
		}
	}

	private approach(steer: Steer, foe: Foe) {
		const walker: Walker = this.walker
		this.retreat = Number.max(0, this.retreat - DT)
		this.isFinishing = false
		if (foe.action === 'fallen' || walker.isBusy || Option.isNone(walker.deck)) return
		const way = wayTo(walker, foe)
		const site = this.place.site
		const wish = this.fromScreen(steer.u, steer.v)
		const isSeeking = this.retreat <= 0 && way.far < 4.2 && wish[0] * way.x + wish[1] * way.z > 0.18
		const along = this.place.line.closest(walker.x, walker.z).along
		const gate = foe.kind === 'doorman'
		const isAtDoor = gate
			? way.far < 5.96 && !this.isWithdrawn
			: along >= site.from && along < site.to && way.far < site.gap && !this.isWithdrawn
		if (!(isSeeking || isAtDoor) || (!gate && !site.isLevel(walker.y))) return
		this.isFinishing = walker.isSwinging
		if (this.isFinishing) return
		this.isFighting = true
		this.isWithdrawn = false
		this.free = 0
		this.isApproaching = Math.abs(steer.u) < 0.23 && steer.v < -0.4
		this.duelist.enter(walker, foe)
		const next = this.next
		this.next = Option.none()
		Option.map(next, name => {
			this.orderFight({isDown: true, name, way: Option.none()}, foe)
		})
	}

	// Straight ahead leads to the enemy while the picture still turns, not past it.
	private stick(steer: Steer, foe: Foe) {
		const size = Number.max(1, Math.hypot(steer.u, steer.v))
		const wish = this.fromScreen(steer.u / size, steer.v / size)
		if (Math.abs(steer.u) > 0.25 || steer.v > -0.3) this.isApproaching = false
		if (!this.isApproaching) return {x: wish[0], z: wish[1]}
		const way = wayTo(this.duelist, foe)
		const speed = clamp(-steer.v) * soft(way.far, 2.08, 2.71)
		return {x: way.x * speed, z: way.z * speed}
	}

	private fight(steer: Steer, timeline: Timeline) {
		const duelist: Duelist = this.duelist
		this.walker.aim = steer.aim
		this.walker.tilt = steer.tilt
		const stick = this.stick(steer, timeline.foe)
		const way = wayTo(duelist, timeline.foe)
		const isLeaving = -(stick.x * way.x + stick.z * way.z) > 0.39
		this.free = clamp(this.free + (isLeaving ? DT / 0.85 : -DT * 4.8))
		const isOver = timeline.foe.action === 'fallen' && timeline.foe.age * DT > 0.87
		if (duelist.isStanding && duelist.lift <= 0 && (isOver || way.far > 8 || this.free >= 1)) {
			this.isWithdrawn = !isOver
			this.leave()
			return
		}
		const from = [duelist.x, duelist.z] as const
		duelist.step(stick, timeline)
		this.dx = (duelist.x - from[0]) / DT
		this.dz = (duelist.z - from[1]) / DT
		this.yaw += wrap(duelist.yaw - this.yaw) * (1 - Math.exp(-DT * 24))
	}

	private leave() {
		this.isFighting = false
		this.free = 0
		this.retreat = 0.89
		this.walker.land([this.duelist.x, this.duelist.y, this.duelist.z], this.yaw)
	}

	// Turns the eyes before anybody played.
	look(aim: number, tilt: number) {
		this.walker.aim = aim
		this.walker.tilt = tilt
	}

	// Set down somewhere, whatever they were doing.
	warp(to: Place['start']) {
		this.isFighting = false
		this.isWithdrawn = false
		this.focus = 0
		if (this.duelist.hp <= 0) this.duelist.hp = LIFE
		this.walker.warp(to)
		this.yaw = this.walker.yaw
	}

	take() {
		const taken = this.duelist.take()
		const happenings = Array.appendAll(this.happenings, taken.happenings)
		this.happenings = []
		return {deeds: taken.deeds, happenings}
	}

	// Whether the hands are full, so a gesture waits.
	get isBusy() {
		return this.isFighting ? this.duelist.isBusy : this.isFinishing
	}

	get body() {
		const walker: Walker = this.walker
		const duelist: Duelist = this.duelist
		const shared = {
			aim: walker.aim,
			clock: this.clock,
			dx: this.dx,
			dz: this.dz,
			hp: duelist.hp,
			isFighting: this.isFighting,
			parries: duelist.parries,
			tilt: walker.tilt,
			yaw: this.yaw
		}
		if (!this.isFighting) {
			return {
				...shared,
				act: walker.act,
				air: walker.air,
				airHeight: walker.airHeight,
				beyond: walker.beyond,
				deck: walker.deck,
				dy: walker.dy,
				floor: walker.floor,
				isJumped: walker.isJumped,
				pace: walker.pace,
				passage: walker.passage,
				stop: 0,
				x: walker.x,
				y: walker.y,
				z: walker.z
			} satisfies Body
		}
		const act: Act = duelist.act
		return {
			...shared,
			act,
			air: act.kind === 'jump' ? act.since : 0,
			airHeight: duelist.lift,
			beyond: 0,
			deck: duelist.lift > 0 ? Option.none() : this.place.ground.under(duelist.x, duelist.y + 0.33, duelist.z).kind,
			dy: act.kind === 'jump' ? 10 * (act.total - 2 * act.since) : 0,
			floor: duelist.y - duelist.lift,
			isJumped: false,
			pace: Number.min(act.kind === 'dodge' ? 29 : 7, Math.hypot(this.dx, this.dz)),
			passage: Option.none(),
			stop: duelist.stop,
			x: duelist.x,
			y: duelist.y,
			z: duelist.z
		} satisfies Body
	}
}
