// Caged light runs round him, stops dead to look, and runs past him; near him it strikes once right round.
import {Array} from 'effect'

import type {Act} from './act.ts'
import {exactAsin, exactCos, exactSin} from './exact.ts'
import type {Fighter} from './fighter.ts'
import {clamp, larger, smaller, wrap} from './math.ts'
import {DT, MOOD, Mind} from './mind.ts'
import type {Roll, Shies, Ways} from './mind.ts'
import type {Vec} from './vector.ts'

const QUARTERS = [0, 1, 2, 3] as const
const SIDES = [-1, 0, 1] as const

export type CagedWays = Ways & {
	// How often another run follows the one before.
	readonly again: number
	// How often it answers a blow that met nothing, and from how near by going round and from how far by a run.
	readonly answers: {readonly chance: number; readonly circle: number; readonly run: readonly [number, number]}
	// Seconds it keeps away after it has backed off.
	readonly backs: {readonly waits: Roll; readonly wide: number}
	// How often it answers three blows in a row, else it hops off and keeps away.
	readonly fedUp: {readonly chance: number; readonly steel: number; readonly waits: Roll; readonly wide: number}
	// How impatient it is before it strikes somebody next to it, and when it no longer asks what ground it stands on; how
	// fast that grows, as it comes and with somebody next to it.
	readonly heat: {
		readonly comes: number
		readonly lasts: number
		readonly near: number
		readonly range: number
		readonly strikes: Roll
	}
	readonly level: number
	// Seconds it looks before it runs, and how often it then does.
	readonly looks: {readonly chance: number; readonly range: readonly [number, number]; readonly waits: Roll}
	// A loaded blow let go of: from how near and how often it is off to a side.
	readonly release: {readonly aside: Roll; readonly chance: number; readonly range: number}
	// Metres from him at which it runs round, how often it turns back, and how long until it looks: pressed, and again.
	readonly ring: {readonly again: Roll; readonly at: number; readonly turns: number; readonly waits: Roll}
	// Its run past him: metres between its line and him, metres a second at most, seconds until which its way is chosen, and
	// until which its sword still trails.
	readonly run: {
		readonly beside: number
		readonly chosen: number
		readonly fastest: number
		readonly from: number
		readonly trails: number
	}
	readonly seizes: number
	readonly shies: Shies
	// How fast it goes round.
	readonly swings: Roll
}

export class CagedMind extends Mind<CagedWays> {
	// It runs in and out by nature: were the ways round forgotten each time, it would do so for ever between things.
	protected override goesRound() {
		this.heat += DT * this.ways.heat.comes
	}

	// Room to run past him and come to a stop behind.
	private get isFree() {
		const far = smaller(this.range + 2.6, 9)
		return this.me.contact.room(this.me.place, exactSin(this.to), exactCos(this.to), far) >= this.range + 1.8
	}

	private rise(angle: number, far: number) {
		const at: Vec = this.me.place
		return this.me.ground.height(at.x + exactSin(angle) * far, at.z + exactCos(angle) * far, at.y + 0.8) - at.y
	}

	// Even enough for a blade that goes round a hand over the ground: a slope is followed; a step, an edge or a wall is not.
	private get level() {
		return Array.every(QUARTERS, nth => {
			const angle = (nth * Math.PI) / 4
			const ahead = this.rise(angle, 3)
			const behind = this.rise(angle + Math.PI, 3)
			return (
				Math.abs(ahead) < 1.3 &&
				Math.abs(behind) < 1.3 &&
				Math.abs(ahead + behind) < 0.5 &&
				Math.abs(this.rise(angle, 1.5) - ahead / 2) < 0.4 &&
				Math.abs(this.rise(angle + Math.PI, 1.5) - behind / 2) < 0.4
			)
		})
	}

	// Where there is no such ground it takes what lies towards him, or it would never strike there: a wall beside it stops
	// the blade, and that is his moment.
	private get even() {
		return Array.every(SIDES, side => {
			const far = this.rise(this.to + side * 0.5, 2.4)
			return Math.abs(far) < 1.6 && Math.abs(this.rise(this.to + side * 0.5, 1.2) - far / 2) < 0.4
		})
	}

	private get near() {
		return this.heat > this.ways.heat.lasts || this.level || this.even
	}

	// Where it runs so that he is on the side of the sword, and how fast, to be there when the edge is. He may walk back as
	// he likes, it runs on past him.
	private lead(act: Act) {
		const him: Fighter = this.me.foe
		const range = larger(this.range, this.ways.run.beside + 0.05)
		const left = larger(0.08, act.def.touch - 0.02 - act.t)
		this.me.course = this.to + exactAsin(smaller(0.9, this.ways.run.beside / range))
		const along = Math.sqrt(larger(0, range * range - this.ways.run.beside * this.ways.run.beside)) - 0.3
		const [from] = act.def.roams
		const time = act.t < from + 0.1 ? act.def.touch - from - 0.08 : left
		const goes = him.velocity.x * exactSin(this.me.course) + him.velocity.z * exactCos(this.me.course)
		this.me.act.reach = clamp(along / time + goes, 4.5, this.ways.run.fastest)
		this.me.faceTo(this.me.course)
	}

	private announce(act: Act) {
		this.heat = 0
		this.commit(act.name, this.table.chronicle.tick, act.rate)
	}

	private pass() {
		const act = this.me.start('pass')
		this.lead(act)
		// From behind his back its sign lasts longer.
		if (Math.abs(wrap(this.to + Math.PI - this.me.foe.yaw)) > 1.2) act.rate = 0.72
		this.announce(act)
	}

	private circle(rate = this.draw(this.ways.swings)) {
		this.me.strike('circle')
		this.me.faceTo(this.to)
		this.me.act.rate = rate
		this.announce(this.me.act)
	}

	protected carryOut() {
		if (this.order.move === 'pass') this.pass()
		else this.circle(this.order.rate)
	}

	protected engage() {
		this.notice()
		if (this.leavesLoad()) return
		if (this.me.act.on) this.during(this.me.act)
		else if (!this.steps()) this.choose()
	}

	private choose() {
		this.rank()
		this.may = this.mayStrike(this.ways.level)
		if (this.fedUp() || this.leapsOff(this.ways.shies, this.ways.backs.wide, this.ways.backs.waits)) return
		if (!this.answers() && !this.pressed() && !this.looks() && !this.runsAgain()) this.move()
	}

	// Into the moment in which he loads or is spent.
	private steps() {
		if (!this.seizes(this.ways.seizes)) return false
		if (this.range > this.ways.run.from && this.isFree) this.pass()
		else if (this.range < this.ways.run.from && this.near) this.circle()
		return this.me.act.on
	}

	private runsAgain() {
		if (!this.takesUp() || this.range <= this.ways.run.from || !this.may || !this.isFree) return false
		this.pass()
		return true
	}

	// It sees a loaded blow come, and most times it is gone, also out of its own run; the blow spent, it comes at once.
	private leavesLoad() {
		if (!this.seesRelease()) return false
		const act: Act = this.me.act
		if (act.on && !(act.name === 'pass' && act.t < this.ways.run.trails)) return false
		const how = this.ways.release
		if (this.me.alt > 0 || this.range >= how.range || this.dice.roll() >= how.chance) return false
		this.hopAside(how.aside)
		this.me.faceTo(this.to)
		this.set(MOOD.still, 0.05)
		this.wary = true
		this.heat = 2
		return true
	}

	private during(act: Act) {
		if (act.name === 'pass') this.runPast(act)
		else if (act.name === 'circle') this.goRound(act)
		else if (act.name === 'hurt') this.heat = larger(this.heat, 1.4)
	}

	private runPast(act: Act) {
		if (act.t >= act.def.roams[0]) this.me.act.rate = 1
		if (act.t < this.ways.run.chosen) this.lead(act)
		else if (!act.struck && act.t < this.ways.run.trails && act.waited < 0.5) this.runAfter(act)
		if (act.t > 2 && act.t <= 2 + DT) this.again = this.dice.roll() < this.ways.again
		if (!act.roams) return
		this.me.want.put(exactSin(this.me.course) * act.reach, 0, exactCos(this.me.course) * act.reach)
	}

	// Whoever backs off is run after: the sword waits until it is beside him, for half a second at most.
	private runAfter(act: Act) {
		const him: Fighter = this.me.foe
		const s = exactSin(this.me.course)
		const c = exactCos(this.me.course)
		const on = (him.place.x - this.me.place.x) * s + (him.place.z - this.me.place.z) * c - 0.3
		const off = him.velocity.x * exactSin(this.to) + him.velocity.z * exactCos(this.to)
		const aside = him.velocity.x * exactCos(this.to) - him.velocity.z * exactSin(this.to)
		const flees = off > larger(2, Math.abs(aside))
		if (on <= act.reach * (act.def.touch - act.t) || (!flees && act.waited === 0)) return
		act.lingers(DT)
		this.me.act.rate = 0.02
		this.me.act.reach = smaller(this.ways.run.fastest, act.reach + DT * 12)
		if (this.range <= 1.7 || !flees) return
		const by = wrap(this.to + exactAsin(this.ways.run.beside / this.range) - this.me.course)
		this.me.course += clamp(by, -DT * 5, DT * 5)
		this.me.faceTo(this.me.course)
	}

	// As it swings it steps after who gives way.
	private goRound(act: Act) {
		if (act.t < act.def.track) this.me.faceTo(this.to)
		if (act.t > 0.75 && act.t < 0.8 && this.range > 2.05 && act.waited < 0.5) act.lingers(DT, 0.775)
		if (!act.roams) return
		const early = this.range > 1.7 ? 1.5 : 0
		this.heads(act.t < 0.74 ? early : clamp((this.range - 1.6) * 8, 0, 6.5))
	}

	// Three blows in a row it does not take, and right after one it is off.
	private fedUp() {
		const how = this.ways.fedUp
		if (!this.snaps(how.steel)) return false
		if (this.dice.roll() < how.chance && this.may && this.level) {
			this.circle()
		} else {
			this.hopBack(how.wide)
			this.keepsOff(how.waits)
		}
		return true
	}

	// His blow has met nothing, and is spent in this step.
	private get missed() {
		const blow: Act = this.me.foe.act
		const after = blow.t - blow.def.bite[1]
		return blow.def.power !== 0 && !blow.struck && after > 0 && after <= DT && this.me.foe.slow <= 0
	}

	private answers() {
		const how = this.ways.answers
		if (!this.may || !this.missed || this.dice.roll() >= how.chance) return false
		if (this.range < how.circle && this.level) this.circle()
		else if (this.range > how.run[0] && this.range < how.run[1] && this.isFree) this.pass()
		return this.me.act.on
	}

	// Somebody next to it makes it impatient fast.
	private pressed() {
		if (this.range >= this.ways.heat.range || this.me.foe.dead) return false
		this.heat += DT * this.ways.heat.near
		if (this.heat > this.draw(this.ways.heat.strikes) && this.may && (this.level || (this.heat > 1.5 && this.near))) {
			this.circle()
			return true
		}
		if (this.mood === MOOD.still) this.set(MOOD.ring, this.draw(this.ways.ring.waits))
		return false
	}

	// It stops to look only where a run past him can follow.
	private looks() {
		if (this.may && this.heat > this.ways.heat.lasts && this.mood !== MOOD.come) this.set(MOOD.come, 2.2)
		if (this.t <= this.wait) return false
		if (this.mood === MOOD.still) return this.looked()
		if (this.may && this.range < this.ways.looks.range[1] && !this.isFree) this.set(MOOD.come, 2.2)
		else this.set(MOOD.still, this.draw(this.ways.looks.waits) * (this.crowd > 0 ? 0.3 : 1))
		return false
	}

	// It has looked: past him, or on.
	private looked() {
		const [least, most] = this.ways.looks.range
		const chance = this.wary ? 1 : this.ways.looks.chance
		if (this.may && this.range > least && this.range < most && this.dice.roll() < chance) {
			this.wary = false
			if (this.isFree) this.pass()
			else this.set(MOOD.come, 2.2)
			return this.me.act.on
		}
		this.wary = true
		if (this.dice.roll() < this.ways.ring.turns) this.side = -this.side
		this.set(MOOD.ring, this.draw(this.ways.ring.again) * (this.crowd > 0 ? 0.5 : 1.07))
		return false
	}

	private move() {
		const still = this.mood === MOOD.still && this.range < 7
		if (this.me.foe.dead || still) {
			this.me.faceTo(this.to)
			if (this.me.foe.dead && this.range < 4) this.heads(-1.2)
			return
		}
		this.me.faces = false
		if (this.mood === MOOD.come) {
			this.comesIn()
			return
		}
		this.rounds((this.range - this.ways.ring.at - 0.25 * this.crowd) * 0.8)
		this.me.want.unit().scale(this.ways.pace)
		this.bends()
	}

	private comesIn() {
		this.heat += DT * this.ways.heat.comes
		if (this.range < (this.heat > this.ways.heat.lasts ? 3.1 : 2.4)) {
			if (this.may && this.near) {
				this.circle()
				return
			}
			this.set(MOOD.ring, 0.5)
		}
		this.heads(this.ways.pace)
		this.me.want.scale(0.8)
		this.detour.bend(this.me, DT)
	}
}
