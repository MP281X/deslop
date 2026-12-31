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
	private free(range: number, to: number) {
		return this.me.contact.room(this.me.place, exactSin(to), exactCos(to), smaller(range + 2.6, 9)) >= range + 1.8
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
	private even(to: number) {
		return Array.every(SIDES, side => {
			const far = this.rise(to + side * 0.5, 2.4)
			return Math.abs(far) < 1.6 && Math.abs(this.rise(to + side * 0.5, 1.2) - far / 2) < 0.4
		})
	}

	private near(to: number) {
		return this.heat > this.ways.heat.lasts || this.level || this.even(to)
	}

	// Where it runs so that he is on the side of the sword, and how fast, to be there when the edge is. He may walk back as
	// he likes, it runs on past him.
	private lead(act: Act) {
		const him: Fighter = this.me.foe
		const range = larger(this.me.range, this.ways.run.beside + 0.05)
		const left = larger(0.08, act.def.touch - 0.02 - act.t)
		this.me.course = this.me.toward + exactAsin(smaller(0.9, this.ways.run.beside / range))
		const along = Math.sqrt(larger(0, range * range - this.ways.run.beside * this.ways.run.beside)) - 0.3
		const [from] = act.def.roams
		const time = act.t < from + 0.1 ? act.def.touch - from - 0.08 : left
		const goes = him.velocity.x * exactSin(this.me.course) + him.velocity.z * exactCos(this.me.course)
		act.reaches(clamp(along / time + goes, 4.5, this.ways.run.fastest))
		this.me.faceTo(this.me.course)
	}

	private announce(act: Act) {
		this.heat = 0
		this.commit(act.name, this.table.chronicle.tick, act.rate)
	}

	private pass(to: number) {
		const act = this.me.start('pass')
		this.lead(act)
		// From behind his back its sign lasts longer.
		if (Math.abs(wrap(to + Math.PI - this.me.foe.yaw)) > 1.2) act.rate = 0.72
		this.announce(act)
	}

	private circle(to: number, rate = this.draw(this.ways.swings)) {
		this.me.strike('circle')
		this.me.faceTo(to)
		this.me.act.rate = rate
		this.announce(this.me.act)
	}

	protected carryOut() {
		if (this.order.move === 'pass') this.pass(this.me.toward)
		else this.circle(this.me.toward, this.order.rate)
	}

	protected engage(range: number, to: number) {
		this.notice()
		if (this.leavesLoad(range, to)) return
		if (this.me.act.on) {
			this.during(this.me.act, range, to)
			return
		}
		if (this.steps(range, to)) return
		this.rank(range)
		const mine = this.mayStrike(this.ways.level)
		if (this.fedUp(to, {mine}) || this.backsOff(range, to)) return
		if (mine && this.answers(range, to)) return
		if (this.pressed(range, to, {mine})) return
		if (mine && this.heat > this.ways.heat.lasts && this.mood !== MOOD.come) this.set(MOOD.come, 2.2)
		if (this.t > this.wait && this.looked(range, to, {mine})) return
		if (this.runsAgain(range, to, {mine})) return
		this.move(range, to, {mine})
	}

	// Into the moment in which he loads or is spent.
	private steps(range: number, to: number) {
		if (!this.seizes(range, this.ways.seizes)) return false
		if (range > this.ways.run.from && this.free(range, to)) this.pass(to)
		else if (range < this.ways.run.from && this.near(to)) this.circle(to)
		return this.me.act.on
	}

	private runsAgain(range: number, to: number, turn: {readonly mine: boolean}) {
		if (!this.again) return false
		this.again = false
		if (range <= this.ways.run.from || !turn.mine || !this.free(range, to)) return false
		this.pass(to)
		return true
	}

	// It sees a loaded blow come, and most times it is gone, also out of its own run; the blow spent, it comes at once.
	private leavesLoad(range: number, to: number) {
		if (!this.seesRelease()) return false
		const act: Act = this.me.act
		if (
			(act.on && !(act.name === 'pass' && act.t < this.ways.run.trails)) ||
			this.me.alt > 0 ||
			range >= this.ways.release.range ||
			this.dice.roll() >= this.ways.release.chance
		) {
			return false
		}
		this.hopAside(this.ways.release.aside)
		this.me.faceTo(to)
		this.set(MOOD.still, 0.05)
		this.wary = true
		this.heat = 2
		return true
	}

	private during(act: Act, range: number, to: number) {
		if (act.name === 'pass') this.runPast(act, range, to)
		else if (act.name === 'circle') this.goRound(act, range, to)
		else if (act.name === 'hurt') this.heat = larger(this.heat, 1.4)
	}

	private runPast(act: Act, range: number, to: number) {
		if (act.t >= act.def.roams[0]) act.goesAt(1)
		if (act.t < this.ways.run.chosen) this.lead(act)
		else if (!act.struck && act.t < this.ways.run.trails && act.waited < 0.5) this.runAfter(act, range, to)
		if (act.t > 2 && act.t <= 2 + DT) this.again = this.dice.roll() < this.ways.again
		if (!act.roams) return
		this.me.want.put(exactSin(this.me.course) * act.reach, 0, exactCos(this.me.course) * act.reach)
	}

	// Whoever backs off is run after: the sword waits until it is beside him, for half a second at most.
	private runAfter(act: Act, range: number, to: number) {
		const him: Fighter = this.me.foe
		const s = exactSin(this.me.course)
		const c = exactCos(this.me.course)
		const on = (him.place.x - this.me.place.x) * s + (him.place.z - this.me.place.z) * c - 0.3
		const off = him.velocity.x * exactSin(to) + him.velocity.z * exactCos(to)
		const aside = him.velocity.x * exactCos(to) - him.velocity.z * exactSin(to)
		const flees = off > larger(2, Math.abs(aside))
		if (on <= act.reach * (act.def.touch - act.t) || (!flees && act.waited === 0)) return
		act.lingers(DT)
		act.goesAt(0.02)
		act.reaches(smaller(this.ways.run.fastest, act.reach + DT * 12))
		if (range <= 1.7 || !flees) return
		const by = wrap(to + exactAsin(this.ways.run.beside / range) - this.me.course)
		this.me.course += clamp(by, -DT * 5, DT * 5)
		this.me.faceTo(this.me.course)
	}

	// As it swings it steps after who gives way.
	private goRound(act: Act, range: number, to: number) {
		if (act.t < act.def.track) this.me.faceTo(to)
		if (act.t > 0.75 && act.t < 0.8 && range > 2.05 && act.waited < 0.5) {
			act.lingers(DT, 0.775)
		}
		const early = range > 1.7 ? 1.5 : 0
		const speed = act.t < 0.74 ? early : clamp((range - 1.6) * 8, 0, 6.5)
		if (act.roams) this.me.want.put(exactSin(to) * speed, 0, exactCos(to) * speed)
	}

	// Three blows in a row it does not take, and right after one it is off.
	private fedUp(to: number, turn: {readonly mine: boolean}) {
		if (!this.snaps(this.ways.fedUp.steel)) return false
		if (this.dice.roll() < this.ways.fedUp.chance && turn.mine && this.level) {
			this.circle(to)
		} else {
			this.hopBack(this.ways.fedUp.wide)
			this.set(MOOD.ring, this.draw(this.ways.fedUp.waits))
		}
		this.me.faceTo(to)
		return true
	}

	private backsOff(range: number, to: number) {
		if (!this.shies(range, this.ways.shies)) return false
		this.hopBack(this.ways.backs.wide)
		this.me.faceTo(to)
		this.set(MOOD.ring, this.draw(this.ways.backs.waits))
		return true
	}

	// A blow that met nothing is answered at the moment it is spent.
	private answers(range: number, to: number) {
		const blow: Act = this.me.foe.act
		const [, spent] = blow.def.bite
		if (blow.def.power === 0 || blow.struck || blow.t <= spent || blow.t > spent + DT || this.me.foe.slow > 0) {
			return false
		}
		const how = this.ways.answers
		if (this.dice.roll() >= how.chance) return false
		if (range < how.circle && this.level) this.circle(to)
		else if (range > how.run[0] && range < how.run[1] && this.free(range, to)) this.pass(to)
		return this.me.act.on
	}

	// Somebody next to it makes it impatient fast.
	private pressed(range: number, to: number, turn: {readonly mine: boolean}) {
		if (range >= this.ways.heat.range || this.me.foe.dead) return false
		this.heat += DT * this.ways.heat.near
		if (
			this.heat > this.draw(this.ways.heat.strikes) &&
			turn.mine &&
			(this.level || (this.heat > 1.5 && this.near(to)))
		) {
			this.circle(to)
			return true
		}
		if (this.mood === MOOD.still) this.set(MOOD.ring, this.draw(this.ways.ring.waits))
		return false
	}

	private stopsToLook(range: number, to: number, turn: {readonly mine: boolean}) {
		if (turn.mine && range < this.ways.looks.range[1] && !this.free(range, to)) this.set(MOOD.come, 2.2)
		else this.set(MOOD.still, this.draw(this.ways.looks.waits) * (this.crowd > 0 ? 0.3 : 1))
	}

	// It has looked: past him, or on. It stops to look only where a run past him can follow.
	private looked(range: number, to: number, turn: {readonly mine: boolean}) {
		if (this.mood !== MOOD.still) {
			this.stopsToLook(range, to, turn)
			return false
		}
		if (
			turn.mine &&
			range > this.ways.looks.range[0] &&
			range < this.ways.looks.range[1] &&
			this.dice.roll() < (this.wary ? 1 : this.ways.looks.chance)
		) {
			this.wary = false
			if (this.free(range, to)) {
				this.pass(to)
				return true
			}
			this.set(MOOD.come, 2.2)
			return false
		}
		this.wary = true
		if (this.dice.roll() < this.ways.ring.turns) this.side = -this.side
		this.set(MOOD.ring, this.draw(this.ways.ring.again) * (this.crowd > 0 ? 0.5 : 1.07))
		return false
	}

	private move(range: number, to: number, turn: {readonly mine: boolean}) {
		const s = exactSin(to)
		const c = exactCos(to)
		if (this.me.foe.dead) {
			this.me.faceTo(to)
			if (range < 4) this.me.want.put(-s * 1.2, 0, -c * 1.2)
			return
		}
		if (this.mood === MOOD.still && range < 7) {
			this.me.faceTo(to)
			return
		}
		this.me.faces = false
		if (this.mood === MOOD.come) {
			this.comesIn(range, to, turn)
			return
		}
		const ahead = clamp((range - this.ways.ring.at - 0.25 * this.crowd) * 0.8, -1, 1)
		const aside = this.side * Math.sqrt(1 - ahead * ahead * 0.8)
		this.me.want.put(s * ahead + c * aside, 0, c * ahead - s * aside).unit()
		this.me.want.scale(this.ways.pace)
		this.detour.bend(this.me, DT)
		if (this.detour.isStuck) this.side = -this.side
	}

	private comesIn(range: number, to: number, turn: {readonly mine: boolean}) {
		this.heat += DT * this.ways.heat.comes
		if (range < (this.heat > this.ways.heat.lasts ? 3.1 : 2.4)) {
			if (turn.mine && this.near(to)) {
				this.circle(to)
				return
			}
			this.set(MOOD.ring, 0.5)
		}
		this.me.want.put(exactSin(to) * this.ways.pace * 0.8, 0, exactCos(to) * this.ways.pace * 0.8)
		this.detour.bend(this.me, DT)
	}
}
