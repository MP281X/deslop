// Half drawn walks up to him and never back, its red side first, no faster round than he walks. Two questions: which way
// out of the claw, and whether he dares to strike the arm that comes for him.
import type {Act} from './act.ts'
import {exactCos, exactSin} from './exact.ts'
import type {Fighter} from './fighter.ts'
import {clamp, larger, smaller, wrap} from './math.ts'
import {DT, Mind} from './mind.ts'
import type {Dice, Table} from './mind.ts'
import {leftOf} from './motion.ts'
import type {Tape} from './tape.ts'

// Radians a second it turns, metres a second it walks, and those while he is far.
const TURNS = 1.7
const WALKS = 1.35
const LATE = 2.6
// Metres from him at which the stamp of the claw ends.
const STAMP = 1.3

type Turn = {readonly mine: boolean}

export class HalfMind extends Mind {
	protected readonly pairs = false
	// Another blow follows the one before.
	private again = false

	constructor(me: Fighter, table: Table, dice: Dice) {
		super(me, table, dice, LATE)
	}

	private turnTo(to: number, speed = TURNS) {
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

	// It does not leap out of the way of a crescent: it lets it break on its iron arm.
	protected override sidesteps() {
		this.me.steel = larger(this.me.steel, 0.2 + this.me.range / 30)
		return false
	}

	// A loading that it sees, and means to answer: once for each.
	private sees() {
		const act: Act = this.me.foe.act
		if (act.name !== 'heavy' || act.let || this.load > 0 || act.held <= 0.05 + this.dice.roll() * 0.4) return false
		this.load = 1
		return this.dice.roll() < 0.8
	}

	protected engage(range: number, to: number) {
		if (this.me.foe.act.name !== 'heavy') this.load = 0
		if (this.answersThird(to)) return
		if (this.me.act.on) {
			this.during(this.me.act, range, to)
			return
		}
		if (range < 3.9 && this.seizes(range, 0.5)) {
			this.claw()
			return
		}
		const nth = this.rank(range)
		const him: Fighter = this.me.foe
		const down = him.dead || him.act.def.lying
		const level = Math.abs(him.place.y - this.me.place.y) < 1.6
		const mine = !down && level && this.turn() && this.me.clear()
		if (this.fedUp(range, {mine})) return
		if (down) {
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
		if (this.dice.roll() >= 0.6) return false
		this.claw()
		this.me.steel = larger(this.me.steel, 0.8)
		this.me.bore = false
		this.me.enough = false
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
			act.reaches(clamp(range - STAMP, 0.2, 2.1))
			act.heads(0)
		} else if (act.t < act.def.lunge.to - 0.06 && off < 0.1) {
			const left = larger(0.05, leftOf(act.def, act.reach, act.t))
			act.reaches(larger(act.reach, smaller(2.6, (act.reach * (range - STAMP)) / left)))
			act.heads(clamp(off, -1.1, 0.1))
		}
		if (act.t > 1.2 && act.t <= 1.2 + DT) this.again = this.dice.roll() < 0.35
	}

	// Its arm is out: it walks after him, and rakes whoever it holds, or who loads before it.
	private lookFor(act: Act, range: number, to: number) {
		const held: number = this.me.drawn.grasp
		if (held > 0) {
			this.me.faceTo(to)
			if ((held > 0.5 && (range < 1.65 || held > 1.5)) || this.sees()) this.claw(0.3)
			return
		}
		this.turnTo(to, 1.2)
		if (act.t > 0.6 && act.t < act.def.grabs.till && range > 1.9) {
			this.me.want.put(exactSin(to) * WALKS * 0.9, 0, exactCos(to) * WALKS * 0.9)
		}
		if (range < 3.8 && this.sees()) this.claw()
	}

	// It comes up with the claw.
	private getUp(act: Act, range: number, to: number) {
		if (act.t < act.def.free || range >= 3.6 || this.me.foe.dead || !this.turn()) return
		this.claw()
		this.me.steel = larger(this.me.steel, 0.5)
		this.me.faceTo(to)
	}

	private fedUp(range: number, turn: Turn) {
		if (!this.me.bore && !this.me.enough) return false
		this.me.bore = false
		this.me.enough = false
		this.me.steel = larger(this.me.steel, 0.7)
		if (!turn.mine || range >= 3.6) return false
		this.claw()
		return true
	}

	private strikes(range: number) {
		if (this.followsUp(range)) return true
		// It does not run from a loaded blow: it raises the claw against it, and is not thrown out of that.
		if (range < 3.8 && this.sees()) {
			this.claw()
			return true
		}
		if (this.heat <= 0.5 + this.dice.roll() * 0.99) return false
		if (range < 3.1 && this.dice.roll() < (range < 2.2 ? 0.7 : 0.5)) this.claw()
		else if (range < 3.8 && this.me.foe.act.name !== 'heavy') this.reach()
		return this.me.act.on
	}

	private followsUp(range: number) {
		if (!this.again) return false
		this.again = false
		if (range < 3.4 && this.dice.roll() < 0.8) this.claw()
		else if (range > 2 && range < 4) this.reach()
		return this.me.act.on
	}

	private grow(range: number) {
		const far = range < 4 ? 1.1 : 0.2
		this.heat += DT * (range < 3 ? 1.3 : far) * (this.crowd > 0 ? 1.15 : 1)
	}

	private walk(range: number, to: number, nth: number) {
		this.grow(range)
		// The second one waits further out.
		const near = range > 1.75 + smaller(1, nth) * 1.85 ? WALKS : 0
		const speed = range > 5 ? LATE : near
		this.me.want.put(exactSin(to) * speed, 0, exactCos(to) * speed)
		this.detour.bend(this.me, DT)
		this.turnTo(to + 0.5)
	}

	override keep(tape: Tape) {
		super.keep(tape)
		this.again = tape.flag({on: this.again})
	}
}
