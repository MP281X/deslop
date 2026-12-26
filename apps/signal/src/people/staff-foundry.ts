// The foundry: a smith at his anvil, somebody with a cart who gives way, and two who run behind the iron stack when a fighter comes near.
import {Array, Number} from 'effect'

import {Worker, nearestOf, standing} from './staff.ts'
import type {Staff} from './staff.ts'
import {plus} from './vectors.ts'

import type {Body} from '#rules/body.ts'
import {soft, wrap} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import type {Place} from '#rules/place.ts'

const CART_STARTS: Vec3 = [-5.17, -0.018, -10.27]
// How far it is pushed.
const CART_ROAD = 2.41
// Whoever pushes it, and the cart from its handles to its nose: ahead, radius and height.
const CART_BODY = [
	[0.09, 0.37, 1.81],
	[0.87, 0.501, 1.05],
	[1.55, 0.623, 1.19],
	[2.1, 0.593, 1.19]
] as const
// Metres a second.
const RUN = 4.29
// Seconds to get going and to stop.
const START = 0.23
const CART_YAW = Math.PI - 0.133
const CART_WAY: Vec3 = [Math.sin(CART_YAW), 0, Math.cos(CART_YAW)]

// The way of one of the two to the outside of the iron stack, from where they look back.
class Flight {
	readonly worker: Worker
	private readonly far: number
	private readonly from: Vec3
	private readonly late: number
	private readonly turns: readonly [first: number, last: number]
	private readonly way: Vec3
	private readonly yaw: number

	constructor(
		place: Place,
		options: {
			readonly at: readonly [along: number, aside: number]
			readonly dress: number
			readonly late: number
			readonly refuge: readonly [along: number, aside: number]
			readonly yaw: number
		}
	) {
		const to = place.line.place(...options.refuge)
		const watched = place.line.place(24.28, 0.6)
		this.from = place.line.place(...options.at)
		this.way = [to[0] - this.from[0], 0, to[2] - this.from[2]]
		this.far = Math.hypot(this.way[0], this.way[2])
		this.late = options.late
		this.yaw = options.yaw
		const aim = Math.atan2(this.way[0], this.way[2])
		this.turns = [wrap(aim - options.yaw), wrap(Math.atan2(watched[0] - to[0], watched[2] - to[2]) - aim)]
		this.worker = new Worker({at: this.from, dress: options.dress, gait: 'idle', yaw: options.yaw})
	}

	private goneAfter(age: number, lasts: number) {
		if (age < START) return (age * age * RUN) / (2 * START)
		if (age < lasts - START) return RUN * (age - START / 2)
		return this.far - (Number.max(0, lasts - age) ** 2 * RUN) / (2 * START)
	}

	// `since` seconds after the first of them saw it.
	run(since: number, foe: {readonly isOver: boolean}) {
		const age = since - this.late
		if (age < 0) {
			if (since >= 0) this.worker.gait = 'startled'
			return
		}
		const lasts = this.far / RUN + START
		const gone = this.goneAfter(age, lasts)
		this.worker.at = plus(plus(this.from, this.way, gone / this.far), [0, 0.078, 0])
		this.worker.distance = gone
		this.worker.yaw =
			this.yaw + this.turns[0] * soft(age, 0, 0.24) + this.turns[1] * soft(age, lasts - 0.1, lasts + 0.31)
		if (age <= lasts - 0.025) this.worker.gait = 'flee'
		else this.worker.gait = foe.isOver ? 'idle' : 'startled'
	}
}

export class FoundryStaff implements Staff {
	private readonly cart = new Worker({at: CART_STARTS, dress: 1, gait: 'push', yaw: CART_YAW})
	private clock = Infinity
	private readonly flights: readonly Flight[]
	readonly gaits = ['idle', 'push', 'braced', 'smith', 'flee', 'startled'] as const
	readonly isTending = false
	private scared = Infinity
	private readonly smith = new Worker({
		at: [-4.58, 0.037, -7.77],
		dress: 0,
		gait: 'smith',
		phase: 0.64,
		yaw: Math.PI / 2
	})
	readonly workers: readonly Worker[]

	constructor(place: Place) {
		this.flights = [
			new Flight(place, {at: [24.28, 2.62], dress: 3, late: 0, refuge: [22.43, 5.39], yaw: -1.55}),
			new Flight(place, {at: [26.19, 3.29], dress: 2, late: 0.112, refuge: [23.87, 5.68], yaw: -2.36})
		]
		this.workers = [this.smith, this.cart, ...Array.map(this.flights, flight => flight.worker)]
	}

	bystanders() {
		return [
			standing(this.smith, 0.32, 1.95),
			...Array.map(CART_BODY, part => {
				const at = plus(this.cart.at, CART_WAY, part[0])
				return {r: part[1], tall: part[2], x: at[0], y: at[1], z: at[2]}
			}),
			...Array.map(this.flights, flight => standing(flight.worker, 0.357, 1.802))
		]
	}

	// It waits instead of pushing somebody along the kerb.
	private isInTheWay(body: Body) {
		const x = body.x - CART_STARTS[0]
		const z = body.z - CART_STARTS[2]
		const ahead = x * CART_WAY[0] + z * CART_WAY[2]
		return (
			Math.abs(x * CART_WAY[2] - z * CART_WAY[0]) < 1.17 &&
			ahead > this.cart.distance - 0.12 &&
			ahead < 2.1 + this.cart.distance + 1.23
		)
	}

	move(clock: number, bodies: readonly Body[], foe: {readonly isOver: boolean}) {
		const isWaiting = Array.some(bodies, body => this.isInTheWay(body))
		const step = isWaiting ? 0 : Number.max(0, clock - this.clock) * 0.77
		this.clock = clock
		this.cart.distance = Number.min(CART_ROAD, this.cart.distance + step)
		this.cart.gait = isWaiting || this.cart.distance >= CART_ROAD ? 'braced' : 'push'
		this.cart.at = plus(CART_STARTS, CART_WAY, this.cart.distance)
		if (this.scared === Infinity && Array.some(this.flights, flight => nearestOf(flight.worker, bodies).far < 12.5)) {
			this.scared = clock
		}
		for (const flight of this.flights) flight.run(clock - this.scared, foe)
	}
}
