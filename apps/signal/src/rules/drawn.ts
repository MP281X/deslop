// The arm that is only a drawing: it is drawn on and on, out to him, slower than he walks round it, and holds him.
import {exactAtan2, exactCos, exactHypot, exactSin} from './exact.ts'
import type {Fighter} from './fighter.ts'
import {clamp, larger, smaller, smooth, wrap} from './math.ts'
import type {Tape} from './tape.ts'
import {Vec} from './vector.ts'

// Metres from a chest at which the hand has it.
const NEAR = 0.36

export class Drawn {
	// Seconds it has held him, 0 while it does not.
	grasp = 0
	// 0 it is only drawn, 1 it is there, of paper, as long as it holds him.
	paper = 0
	// The slot of whom it holds.
	whom = -1
	// How far from the shoulder the hand is, 0 while it is an arm like any other; which way, and how high over the ground.
	private far = 0
	private high = 0
	private way = 0
	private readonly me: Fighter
	private readonly spot = new Vec()

	constructor(me: Fighter) {
		this.me = me
	}

	get holds() {
		return this.grasp > 0
	}

	get reaches() {
		return this.far > 0
	}

	// A cut at the line as it holds him or looks for him goes through it.
	get bare() {
		return this.holds || (this.me.act.def.grabs.far > 0 && this.me.act.t < this.me.act.def.grabs.till + 0.25)
	}

	letGo() {
		this.grasp = 0
	}

	private get comes() {
		return this.me.act.t > this.me.act.def.grabs.from && this.me.act.t < this.me.act.def.grabs.till
	}

	// Leads the hand on from where an arm would have it; let go of, it falls, and the line is taken in again.
	draw(hand: Vec, shoulder: Vec, dt: number) {
		this.paper += clamp((this.holds ? 1 : 0) - this.paper, -5 * dt, 9 * dt)
		if (this.holds || this.comes) {
			this.follow(hand, shoulder, dt)
		} else if (this.far > 0) {
			this.far -= 3.2 * dt
			this.high = larger(0.09 * this.me.k, this.high - 3 * dt)
			if (this.far < 0.6) this.far = 0
		}
		if (this.far === 0) return
		this.spot.put(
			shoulder.x + exactSin(this.way) * this.far,
			this.me.place.y + this.high,
			shoulder.z + exactCos(this.way) * this.far
		)
		hand.between(hand, this.spot, smooth(this.far, 0.6, 1.05))
	}

	private follow(hand: Vec, shoulder: Vec, dt: number) {
		const chest: Vec = this.me.foe.rig.chest.at
		const x = chest.x - shoulder.x
		const z = chest.z - shoulder.z
		const range = exactHypot(x, z)
		const to = exactAtan2(x, z)
		if (this.far === 0) {
			this.far = larger(0.5, exactHypot(hand.x - shoulder.x, hand.z - shoulder.z))
			this.way = exactAtan2(hand.x - shoulder.x, hand.z - shoulder.z)
			this.high = hand.y - this.me.place.y
		}
		const grabs = this.me.act.def.grabs
		if (this.holds) this.far += clamp(range - 0.1 - this.far, -9 * dt, 9 * dt)
		else this.far = smaller(smaller(grabs.far, larger(0.5, range - 0.05)), this.far + grabs.speed * dt)
		const by = (this.holds ? 9 : grabs.turn) * dt
		this.way += clamp(wrap(to - this.way), -by, by)
		this.high += clamp(chest.y - 0.02 - this.me.place.y - this.high, -2.5 * dt, 2.5 * dt)
	}

	// A drawn hand that reaches him has him, and he is pulled in: he may cut, not leave.
	clutch() {
		const him: Fighter = this.me.foe
		if (this.holds) {
			if (this.loses(him)) this.letGo()
			else this.haul(him)
			return
		}
		const hand: Vec = this.me.rig.arms[0].grip
		const chest: Vec = him.rig.chest.at
		if (
			!this.comes ||
			!this.reaches ||
			him.dead ||
			!him.firm ||
			him.away ||
			exactHypot(hand.x - chest.x, hand.z - chest.z) >= NEAR ||
			Math.abs(hand.y - chest.y) >= 0.55
		) {
			return
		}
		this.grasp = 0.001
		this.whom = him.slot
		this.me.act.goesAt(0)
		this.me.tell('grasp', hand, 1)
	}

	// Also once the claw that follows has come to where it cuts.
	private loses(him: Fighter) {
		const reaches = this.me.act.def.grabs.far > 0
		const strikes = this.me.act.def.power > 0 && this.me.act.t <= this.me.act.def.bite[0]
		return this.me.dead || him.slot !== this.whom || him.dead || him.act.def.lying || !him.firm || !(reaches || strikes)
	}

	private haul(him: Fighter) {
		this.grasp += this.me.last
		const x = him.place.x - this.me.place.x
		const z = him.place.z - this.me.place.z
		const far = larger(1e-6, exactHypot(x, z))
		// He does not get away, and further off than a metre and a half he is pulled in.
		const by = (larger(0, (him.velocity.x * x + him.velocity.z * z) / far) + 1.7 * clamp((far - 1.45) * 4)) / far
		him.apart.put(him.apart.x - x * by, 0, him.apart.z - z * by)
	}

	keep(tape: Tape) {
		this.far = tape.num(this.far)
		this.grasp = tape.num(this.grasp)
		this.high = tape.num(this.high)
		this.paper = tape.num(this.paper)
		this.way = tape.num(this.way)
		this.whom = tape.num(this.whom)
	}
}
