// Half drawn walks up to him and never back, its red side first, no faster round than he walks. Two questions: which way
// out of the claw, and whether he dares to strike the arm that comes for him.
import type {Act} from './act.ts'
import {clamp, larger, smaller, wrap} from './math.ts'
import {DT, Mind} from './mind.ts'
import type {Roll, Third, Ways} from './mind.ts'
import {leftOf} from './motion.ts'

export type HalfWays = Ways & {
	// Another blow follows the one before: how often, from how near the same one, and from where its hand.
	readonly again: {
		readonly chance: number
		readonly claw: number
		readonly far: number
		readonly reach: readonly [number, number]
	}
	readonly fedUp: {readonly range: number; readonly steel: number}
	// It comes up from the ground with its claw.
	readonly getsUp: {readonly range: number; readonly steel: number}
	// Its hand looks for him while it walks: from and till when, how much slower, how fast it turns.
	readonly gropes: {readonly from: number; readonly pace: number; readonly range: number; readonly turns: number}
	// How impatient it is before it strikes, and how fast that grows, near, further off, far, and beside others.
	readonly heat: {
		readonly crowd: number
		readonly far: number
		readonly mid: number
		readonly near: number
		readonly strikes: Roll
	}
	readonly level: number
	// A loading that it sees, and how often it means to answer that.
	readonly loading: {readonly after: Roll; readonly chance: number; readonly range: number}
	// How often it strikes with its claw, next to him and further off, and from how near it does or reaches.
	readonly picks: {readonly claw: number; readonly far: number; readonly near: number; readonly reach: number}
	readonly seizes: {readonly chance: number; readonly range: number}
	// Metres from him at which the stamp of its claw ends.
	readonly stamp: number
	readonly third: Third
	// Radians a second it turns.
	readonly turns: number
	// Metres a second it walks near him, from how far on it hurries, and where it stops, alone and as the second.
	readonly walk: {readonly far: number; readonly pace: number; readonly second: number; readonly stops: number}
}

export class HalfMind extends Mind<HalfWays> {
	private turnBy(more = 0, speed = this.ways.turns) {
		const most = speed * 0.07
		this.me.faceTo(this.me.yaw + clamp(wrap(this.to + more - this.me.yaw), -most, most))
	}

	private claw(at = 0) {
		this.me.strike('claw')
		this.me.act.t = at
		this.me.act.rate = 0.95 + this.dice.roll() * 0.1
		this.heat = 0
		this.commit('claw', this.table.chronicle.tick, this.me.act.rate)
	}

	private reach() {
		this.me.start('reach')
		this.heat = 0
	}

	protected carryOut() {
		this.claw()
	}

	// A loading that it sees, and means to answer.
	private sees() {
		return this.seesLoading(this.ways.loading.after) && this.dice.roll() < this.ways.loading.chance
	}

	protected engage() {
		if (this.me.foe.act.name !== 'heavy') this.load = 0
		if (this.answersThird()) return
		if (this.me.act.on) this.during(this.me.act)
		else if (this.range < this.ways.seizes.range && this.seizes(this.ways.seizes.chance)) this.claw()
		else this.choose()
	}

	private choose() {
		const nth = this.rank()
		this.may = this.mayStrike(this.ways.level) && this.me.clear()
		if (this.fedUp()) return
		if (this.isDown) {
			this.turnBy()
			this.heat = smaller(this.heat, 0.4)
		} else if (!this.may || !this.strikes()) {
			this.walk(nth)
		}
	}

	// The third quick cut in a row is answered: the claw goes up through it, red as ever, and is not thrown back any more.
	private answersThird() {
		if (this.me.quick <= 2 || this.me.drawn.holds || this.me.foe.dead || !this.turn) return false
		const act: Act = this.me.act
		if (act.on && act.name !== 'hurt' && !(act.name === 'reach' && act.t < 0.5)) return false
		this.me.quick = 0
		if (this.dice.roll() >= this.ways.third.chance) return false
		this.claw()
		this.hardens(this.ways.third.steel)
		this.me.faceTo(this.to)
		return true
	}

	private during(act: Act) {
		if (act.name === 'claw') this.stamp(act)
		else if (act.name === 'reach') this.lookFor(act)
		else if (act.name === 'hurt') this.heat = larger(this.heat, 1.2)
		else if (act.name === 'fall') this.getUp(act)
	}

	// One great stamp, as long as he is away, also after who gives way to its red side.
	private stamp(act: Act) {
		if (act.t < act.def.track) this.me.faceTo(this.to)
		const off = wrap(this.to - this.me.yaw)
		if (act.t < act.def.lunge.from) {
			this.me.act.reach = clamp(this.range - this.ways.stamp, 0.2, 2.1)
			this.me.act.dir = 0
		} else if (act.t < act.def.lunge.to - 0.06 && off < 0.1) {
			const left = larger(0.05, leftOf(act.def, act.reach, act.t))
			this.me.act.reach = larger(act.reach, smaller(2.6, (act.reach * (this.range - this.ways.stamp)) / left))
			this.me.act.dir = clamp(off, -1.1, 0.1)
		}
		if (act.t > 1.2 && act.t <= 1.2 + DT) this.again = this.dice.roll() < this.ways.again.chance
	}

	// Its arm is out: it walks after him, and rakes whoever it holds, or who loads before it.
	private lookFor(act: Act) {
		const held: number = this.me.drawn.grasp
		if (held > 0) {
			this.me.faceTo(this.to)
			if (held > (this.range < 1.65 ? 0.5 : 1.5) || this.sees()) this.claw(0.3)
			return
		}
		const how = this.ways.gropes
		this.turnBy(0, how.turns)
		if (act.t > how.from && act.t < act.def.grabs.till && this.range > how.range) {
			this.heads(this.ways.walk.pace)
			this.me.want.scale(how.pace)
		}
		if (this.range < this.ways.loading.range && this.sees()) this.claw()
	}

	// It comes up with the claw.
	private getUp(act: Act) {
		if (act.t < act.def.free || this.range >= this.ways.getsUp.range || this.me.foe.dead || !this.turn) return
		this.claw()
		this.me.steel = larger(this.me.steel, this.ways.getsUp.steel)
		this.me.faceTo(this.to)
	}

	private fedUp() {
		if (!this.snaps(this.ways.fedUp.steel) || !this.may || this.range >= this.ways.fedUp.range) return false
		this.claw()
		return true
	}

	private strikes() {
		if (this.followsUp()) return true
		// It does not run from a loaded blow: it raises the claw against it, and is not thrown out of that.
		if (this.range < this.ways.loading.range && this.sees()) {
			this.claw()
			return true
		}
		if (this.heat <= this.draw(this.ways.heat.strikes)) return false
		const picks = this.ways.picks
		if (this.range < picks.claw && this.dice.roll() < (this.range < 2.2 ? picks.near : picks.far)) this.claw()
		else if (this.range < picks.reach && this.me.foe.act.name !== 'heavy') this.reach()
		return this.me.act.on
	}

	private followsUp() {
		if (!this.takesUp()) return false
		const how = this.ways.again
		if (this.range < how.far && this.dice.roll() < how.claw) this.claw()
		else if (this.range > how.reach[0] && this.range < how.reach[1]) this.reach()
		return this.me.act.on
	}

	private walk(nth: number) {
		const far = this.range < 4 ? this.ways.heat.mid : this.ways.heat.far
		this.heat += DT * (this.range < 3 ? this.ways.heat.near : far) * (this.crowd > 0 ? this.ways.heat.crowd : 1)
		// The second one waits further out.
		const near = this.range > this.ways.walk.stops + smaller(1, nth) * this.ways.walk.second ? this.ways.walk.pace : 0
		this.walks(this.range > this.ways.walk.far ? this.ways.pace : near)
		this.turnBy(0.5)
	}
}
