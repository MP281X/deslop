// Half drawn walks up to him and never back, its red side first, no faster round than he walks. Two questions: which way
// out of the claw, and whether he dares to strike the arm that comes for him.
import type {Act} from './act.ts'
import {exactCos, exactSin} from './exact.ts'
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

type Turn = {readonly mine: boolean}

export class HalfMind extends Mind<HalfWays> {
	private turnTo(to: number, speed = this.ways.turns) {
		const most = speed * 0.07
		this.me.faceTo(this.me.yaw + clamp(wrap(to - this.me.yaw), -most, most))
	}

	private claw(at = 0) {
		this.me.strike('claw')
		this.me.act.t = at
		this.me.act.goesAt(0.95 + this.dice.roll() * 0.1)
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

	protected engage(range: number, to: number) {
		if (this.me.foe.act.name !== 'heavy') this.load = 0
		if (this.answersThird(to)) return
		if (this.me.act.on) {
			this.during(this.me.act, range, to)
			return
		}
		if (range < this.ways.seizes.range && this.seizes(range, this.ways.seizes.chance)) {
			this.claw()
			return
		}
		const nth = this.rank(range)
		const mine = this.mayStrike(this.ways.level) && this.me.clear()
		if (this.fedUp(range, {mine})) return
		if (this.isDown) {
			this.turnTo(to)
			this.heat = smaller(this.heat, 0.4)
			return
		}
		if (mine && this.strikes(range)) return
		this.walk(range, to, nth)
	}

	// The third quick cut in a row is answered: the claw goes up through it, red as ever, and is not thrown back any more.
	private answersThird(to: number) {
		if (this.me.quick <= 2 || this.me.drawn.holds || this.me.foe.dead) return false
		const act: Act = this.me.act
		if (act.on && act.name !== 'hurt' && !(act.name === 'reach' && act.t < 0.5)) return false
		if (!this.turn()) return false
		this.me.quick = 0
		if (this.dice.roll() >= this.ways.third.chance) return false
		this.claw()
		this.hardens(this.ways.third.steel)
		this.me.faceTo(to)
		return true
	}

	private during(act: Act, range: number, to: number) {
		if (act.name === 'claw') this.stamp(act, range, to)
		else if (act.name === 'reach') this.lookFor(act, range, to)
		else if (act.name === 'hurt') this.heat = larger(this.heat, 1.2)
		else if (act.name === 'fall') this.getUp(act, range, to)
	}

	// One great stamp, as long as he is away, also after who gives way to its red side.
	private stamp(act: Act, range: number, to: number) {
		if (act.t < act.def.track) this.me.faceTo(to)
		const off = wrap(to - this.me.yaw)
		if (act.t < act.def.lunge.from) {
			act.reaches(clamp(range - this.ways.stamp, 0.2, 2.1))
			act.heads(0)
		} else if (act.t < act.def.lunge.to - 0.06 && off < 0.1) {
			const left = larger(0.05, leftOf(act.def, act.reach, act.t))
			act.reaches(larger(act.reach, smaller(2.6, (act.reach * (range - this.ways.stamp)) / left)))
			act.heads(clamp(off, -1.1, 0.1))
		}
		if (act.t > 1.2 && act.t <= 1.2 + DT) this.again = this.dice.roll() < this.ways.again.chance
	}

	// Its arm is out: it walks after him, and rakes whoever it holds, or who loads before it.
	private lookFor(act: Act, range: number, to: number) {
		const held: number = this.me.drawn.grasp
		if (held > 0) {
			this.me.faceTo(to)
			if ((held > 0.5 && (range < 1.65 || held > 1.5)) || this.sees()) this.claw(0.3)
			return
		}
		this.turnTo(to, this.ways.gropes.turns)
		if (act.t > this.ways.gropes.from && act.t < act.def.grabs.till && range > this.ways.gropes.range) {
			this.me.want.put(
				exactSin(to) * this.ways.walk.pace * this.ways.gropes.pace,
				0,
				exactCos(to) * this.ways.walk.pace * this.ways.gropes.pace
			)
		}
		if (range < this.ways.loading.range && this.sees()) this.claw()
	}

	// It comes up with the claw.
	private getUp(act: Act, range: number, to: number) {
		if (act.t < act.def.free || range >= this.ways.getsUp.range || this.me.foe.dead || !this.turn()) return
		this.claw()
		this.me.steel = larger(this.me.steel, this.ways.getsUp.steel)
		this.me.faceTo(to)
	}

	private fedUp(range: number, turn: Turn) {
		if (!this.snaps(this.ways.fedUp.steel)) return false
		if (!turn.mine || range >= this.ways.fedUp.range) return false
		this.claw()
		return true
	}

	private strikes(range: number) {
		if (this.followsUp(range)) return true
		// It does not run from a loaded blow: it raises the claw against it, and is not thrown out of that.
		if (range < this.ways.loading.range && this.sees()) {
			this.claw()
			return true
		}
		if (this.heat <= this.draw(this.ways.heat.strikes)) return false
		const picks = this.ways.picks
		if (range < picks.claw && this.dice.roll() < (range < 2.2 ? picks.near : picks.far)) this.claw()
		else if (range < picks.reach && this.me.foe.act.name !== 'heavy') this.reach()
		return this.me.act.on
	}

	private followsUp(range: number) {
		if (!this.again) return false
		this.again = false
		if (range < this.ways.again.far && this.dice.roll() < this.ways.again.claw) this.claw()
		else if (range > this.ways.again.reach[0] && range < this.ways.again.reach[1]) this.reach()
		return this.me.act.on
	}

	private grow(range: number) {
		const far = range < 4 ? this.ways.heat.mid : this.ways.heat.far
		this.heat += DT * (range < 3 ? this.ways.heat.near : far) * (this.crowd > 0 ? this.ways.heat.crowd : 1)
	}

	private walk(range: number, to: number, nth: number) {
		this.grow(range)
		// The second one waits further out.
		const near = range > this.ways.walk.stops + smaller(1, nth) * this.ways.walk.second ? this.ways.walk.pace : 0
		const speed = range > this.ways.walk.far ? this.ways.pace : near
		this.me.want.put(exactSin(to) * speed, 0, exactCos(to) * speed)
		this.detour.bend(this.me, DT)
		this.turnTo(to + 0.5)
	}
}
