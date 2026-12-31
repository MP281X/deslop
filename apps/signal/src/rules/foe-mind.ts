// The mind of an enemy. It sees late, guesses, and remembers what the other likes to do.
import {Array, Function, Number, Option, String} from 'effect'

import {exactCos, exactSin} from './exact.ts'
import {clamp, isFiniteNumber, larger, smaller} from './math.ts'
import {DT, MOOD, Mind} from './mind.ts'
import type {Roll, Shies, Ways} from './mind.ts'
import type {Tape} from './tape.ts'

export type FoeWays = Ways & {
	// How often a second blow follows the first at once.
	readonly again: number
	// Its blows: the quick one, the wide one, and the one from high up, which needs a sky.
	readonly blows: {readonly high: string; readonly quick: string; readonly wide: string}
	// Blows begun from further off, each a second, and how many once it is impatient.
	readonly comes: {
		readonly eager: number
		readonly heat: number
		readonly often: number
		readonly range: readonly [number, number]
	}
	// Three blows in a row it does not take: how often it hops out of them, else by which blow it answers, by how far the
	// dice go.
	readonly fedUp: {readonly hops: number; readonly quick: number; readonly waits: Roll; readonly wide: number}
	// Getting up, how often it is off to a side at once.
	readonly getsUp: {readonly off: number; readonly range: number; readonly waits: Roll}
	// How fast it grows impatient before a blade, further off, and beside others.
	readonly heat: {readonly crowd: number; readonly far: number; readonly near: number; readonly strikes: Roll}
	// How often it has to see a cut and a dash off before it knows the habit.
	readonly known: number
	// A loading: after how long it notices, how often, and how often it then breaks it instead of stepping back; how often,
	// standing free, its dash is in time.
	readonly loading: {
		readonly after: number
		readonly aside: Roll
		readonly breaks: number
		readonly dodges: number
		readonly notes: number
	}
	// Metres it keeps to while it circles.
	readonly near: number
	// How often the blow it strikes with is the high one, from further off, or the wide one.
	readonly picks: {readonly from: number; readonly high: number; readonly wide: number}
	// How often it answers a dash, how often after one when nobody struck, and with which blow.
	readonly replies: {
		readonly often: number
		readonly quick: number
		readonly range: number
		readonly wasted: {readonly often: number; readonly range: number}
		readonly wide: number
	}
	readonly shies: Shies
	// How often in a second it moves aside, never long in one place before a blade.
	readonly shifts: {readonly aside: Roll; readonly often: number; readonly waits: Roll}
	// How fast it strikes.
	readonly swings: Roll
	// How often it changes sides, and how long until it thinks again.
	readonly walks: {readonly turns: number; readonly waits: Roll}
}

function moodFor(range: number, chance: number) {
	if (range > 3.5) return MOOD.come
	if (chance < 0.55) return MOOD.ring
	if (chance < 0.75) return MOOD.come
	return chance < 0.9 ? MOOD.back : MOOD.still
}

export class FoeMind extends Mind<FoeWays> {
	// Getting up, it has made up its mind.
	private up = false

	// Under a roof nothing comes from high up.
	private below(move: string) {
		return move === this.ways.blows.high && this.me.contact.roofed() ? this.ways.blows.quick : move
	}

	private begin(name: string, rate: number) {
		const range = this.me.range
		// After a loaded blow it answers in kind more often: with one that throws out of loading.
		const kind = name === this.ways.blows.quick && this.was === 'heavy' && this.dice.roll() < 0.95
		const other = range > 2.2 ? this.ways.blows.high : this.ways.blows.wide
		this.me.strike(this.below(kind ? other : name))
		this.me.act.reach = clamp((range - 1.5) / this.me.act.def.lunge.far, 0.3, 1)
		this.me.act.rate = rate
		// Now and then a second one follows at once.
		this.heat = this.dice.roll() < this.ways.again && this.crowd === 0 ? 2 : 0
	}

	private attack(name: string, rate = this.draw(this.ways.swings)) {
		const move = this.below(name)
		if (this.table.notice > 0) {
			if (!this.order.active) this.commit(move, this.table.chronicle.tick + this.table.notice, rate)
			return
		}
		this.begin(move, rate)
		this.commit(this.me.act.name, this.table.chronicle.tick, rate)
	}

	private chase(range: number, rate = 0.95) {
		const move = this.dice.roll() < 0.7 ? this.ways.blows.quick : this.ways.blows.wide
		this.attack(move, rate + this.dice.roll() * 0.1)
		const far = this.me.kind.motions[this.order.move]?.lunge.far ?? 1
		const reach = clamp((range - 0.4) / far, 0.7, 1.9)
		if (this.table.notice > 0) this.order.reach = reach
		else this.me.act.reach = reach
		this.hardens(0.35)
		this.habit *= 0.75
	}

	// Announced: no other answer now.
	protected carryOut() {
		if (this.order.move === this.ways.blows.high && this.me.contact.roofed()) {
			this.cancel()
			return
		}
		const was: string = this.was
		this.was = ''
		this.begin(this.order.move, this.order.rate)
		this.was = was
		if (this.order.reach > 0) this.me.act.reach = this.order.reach
	}

	protected engage(range: number, to: number) {
		// Who comes down has to find his feet first.
		if (this.me.alt > 0.05) {
			this.wary = true
			this.heat = 0
		}
		this.notice()
		if (this.punish(range, to) || this.fedUp() || this.getUp(range)) {
			this.me.faceTo(to)
			return
		}
		if (this.me.act.name !== 'fall') this.up = false
		if (this.me.act.on) {
			if (isFiniteNumber(this.me.act.def.track) && this.me.act.t < this.me.act.def.track) this.me.faceTo(to)
			// Struck, it strikes back soon.
			if (this.me.act.name === 'hurt') this.heat = larger(this.heat, 1)
			return
		}
		if (this.meetsLoad(range, to)) {
			this.me.faceTo(to)
			return
		}
		if (this.followThrough(range, to)) return
		if (this.seizes(range)) {
			this.chase(range)
			this.me.faceTo(to)
			return
		}
		this.fight(range, to)
	}

	private get opening() {
		if (this.me.act.on) return this.me.act.name === 'hurt' && this.me.act.t > 0.1
		return this.news === 'dodge' || String.includes(this.news, 'cut') || this.me.bore
	}

	// It has seen this three times: a cut, and off by a dash. The next cut is answered while it still hurts, by a blow
	// whose step goes to where that dash ends. Or he is met on his way back in, by a blow that comes when his cut is spent.
	private punish(range: number, to: number) {
		if (this.habit <= this.ways.known) return false
		if (this.me.alt <= 0 && range < 3.4 && !this.me.foe.dead && this.opening && this.turn()) {
			this.chase(range)
			return true
		}
		if (this.me.act.on || this.me.foe.act.on || range <= 2.4 || range >= 4.6) return false
		if (this.me.foe.velocity.x * exactSin(to) + this.me.foe.velocity.z * exactCos(to) >= -2.5 || !this.turn()) {
			return false
		}
		this.chase(3, 0.72)
		return true
	}

	// Three blows in a row it does not take: it hops out of them, or answers through them, shown as any other blow.
	private fedUp() {
		if (!this.me.bore && !this.me.enough) return false
		// A blow it has already raised is carried through.
		const raised = this.me.act.def.power > 0 && this.me.act.t < this.me.act.def.bite[1]
		this.me.steel = larger(this.me.steel, raised ? 0.5 : 0.7)
		if (!raised) this.breakOut(this.dice.roll())
		this.me.bore = false
		this.me.enough = false
		return !raised
	}

	private breakOut(chance: number) {
		if (this.me.enough || chance < this.ways.fedUp.hops || !this.turn()) {
			this.hopBack(1.4)
			this.set(MOOD.ring, this.draw(this.ways.fedUp.waits))
			this.heat = 0.6
			return
		}
		const other = chance < this.ways.fedUp.wide ? this.ways.blows.wide : this.ways.blows.high
		this.attack(chance < this.ways.fedUp.quick ? this.ways.blows.quick : other, 1.25)
		this.me.steel = 1
	}

	// Getting up it does not wait for what comes next: it is off to a side at once, or comes up with a blow.
	private getUp(range: number) {
		if (
			this.up ||
			this.me.act.name !== 'fall' ||
			this.me.act.t < this.me.act.def.free ||
			range >= this.ways.getsUp.range
		) {
			return false
		}
		this.up = true
		if (this.dice.roll() < this.ways.getsUp.off) {
			this.hop(Math.PI + this.flip() * (0.3 + this.dice.roll() * 0.8))
			this.set(MOOD.ring, this.draw(this.ways.getsUp.waits))
			this.heat = 0.5
			return true
		}
		if (!this.turn()) return false
		this.attack(this.ways.blows.quick, 1.15)
		this.me.steel = larger(this.me.steel, 0.5)
		return true
	}

	// It does not know that the other loads, and goes on with what it was about to do. One time in four it notices, half a
	// second after it is plainly to be seen, never twice in a row: it steps back until the blow is spent, or breaks it.
	private meetsLoad(range: number, to: number) {
		const heavy = this.me.foe.act.name === 'heavy'
		if (!heavy || this.me.foe.act.let) {
			if (heavy && this.dodgesLoad(range)) return true
			this.rests()
			return false
		}
		if (this.load < 8 && this.notesLoad(range)) return true
		if (this.load <= 9 || range >= 5) return false
		this.me.want.put(-exactSin(to) * 2.2, 0, -exactCos(to) * 2.2)
		this.detour.bend(this.me, DT)
		return true
	}

	private notesLoad(range: number) {
		this.load += DT
		if (this.load <= this.ways.loading.after || range >= 5 || this.me.foe.dead) return false
		this.load = !this.wary && this.dice.roll() < this.ways.loading.notes ? 10 : 8.5
		if (this.load <= 9) return false
		if (this.dice.roll() < this.ways.loading.breaks && this.turn()) this.chase(range)
		else this.hopBack(0.8)
		return true
	}

	private rests() {
		if (this.load > 0) this.wary = this.load > 9
		this.load = 0
	}

	// It sees the loaded blow come, and now and then its dash is in time. Not after it has got out of the last one.
	private dodgesLoad(range: number) {
		if (this.load <= 0 || this.load >= 9 || this.wary || this.me.foe.act.struck || range >= 4) return false
		if (this.dice.roll() >= this.ways.loading.dodges) return false
		this.load = 0
		this.wary = true
		this.heat = 2
		this.hopAside(this.ways.loading.aside)
		return true
	}

	// When a partner has just spent his swing, step in behind it without
	// taking his space. A parry leaves the same opening.
	private followThrough(range: number, to: number) {
		if (this.table.minds.length < 2 || this.isDown || this.me.alt > 0 || range >= 5 || !this.me.clear()) return false
		if (!Array.some(this.allies, mind => Number.between(mind.spent, {maximum: 0.6, minimum: 0}))) return false
		if (this.withAnother()) return true
		this.me.faceTo(to)
		if (range < 4.2 && this.turn()) {
			this.attack(this.ways.blows.quick, 0.9)
		} else {
			const step = clamp(2 * (range - 2.85), 0, 2.4)
			this.me.want.put(
				exactSin(to) * step + exactCos(to) * this.side * 0.42,
				0,
				exactCos(to) * step - exactSin(to) * this.side * 0.42
			)
		}
		return true
	}

	// Impatient, but not over somebody who lies there or whom it cannot reach.
	private grow(range: number) {
		const pace = range < this.ways.near + 0.5 ? this.ways.heat.near : this.ways.heat.far
		this.heat += DT * (this.crowd > 0 ? this.ways.heat.crowd : pace)
		if (this.isDown || !this.me.clear()) this.heat = smaller(this.heat, 0.4)
	}

	private fight(range: number, to: number) {
		const nth = this.rank(range)
		const near = range < this.ways.near + 0.5
		this.grow(range)
		if (range < this.ways.near + 0.8 && !this.isDown && this.me.clear() && this.withAnother()) return
		const mine = this.fights && (this.crowd === 0 || this.turn())
		const may = mine && !this.isDown
		if (this.leaps(range, to) || (may && this.answers(range, to))) return
		if (mine && range < this.ways.near + 0.8 + (nth > 0 ? 1.4 : 0) && this.heat > this.draw(this.ways.heat.strikes)) {
			this.attack(this.pick(range))
			return
		}
		if (near && this.shifts(to)) return
		if (may && this.comesIn(range, to)) return
		this.walk(range, to, nth)
	}

	private withAnother() {
		return Option.match(this.joins(this.ways.blows.quick), {
			onNone: Function.constFalse,
			onSome: order => {
				if (this.table.notice > 0) this.commit(order.move, order.start, order.rate)
				else this.attack(order.move, order.rate)
				return true
			}
		})
	}

	// Never long in one place before a blade.
	private shifts(to: number) {
		if (this.me.foe.dead || this.dice.roll() >= DT * this.ways.shifts.often) return false
		this.hopAside(this.ways.shifts.aside)
		this.keepsOff(to)
		return true
	}

	private pick(range: number) {
		if (range > this.ways.picks.from && this.dice.roll() < this.ways.picks.high) return this.ways.blows.high
		return this.dice.roll() < this.ways.picks.wide ? this.ways.blows.wide : this.ways.blows.quick
	}

	private keepsOff(to: number) {
		this.me.faceTo(to)
		this.set(MOOD.ring, this.draw(this.ways.shifts.waits))
	}

	// Out of a cut that has just begun, the sooner the less life it has.
	private leaps(range: number, to: number) {
		if (!this.shies(range, this.ways.shies)) return false
		this.hopBack(1.1)
		this.keepsOff(to)
		return true
	}

	// A blow into what the other has just spent.
	private answers(range: number, to: number) {
		const heavy = this.me.foe.act.name === 'heavy'
		const late = (heavy || this.me.foe.act.name === 'cut3') && !this.me.foe.act.struck && this.me.foe.act.t > 0.5
		if (late && heavy && range < 5 && this.dice.roll() < DT * 9) {
			this.chase(range)
			this.me.faceTo(to)
			return true
		}
		if (late && range < 3.2 && this.dice.roll() < DT * 9) {
			this.attack(this.ways.blows.quick)
			return true
		}
		const replies = this.me.foe.wasted ? this.ways.replies.wasted : this.ways.replies
		if (this.news !== 'dodge' || range >= replies.range || this.dice.roll() >= replies.often) return false
		this.attack(this.reply())
		return true
	}

	private reply() {
		if (this.dice.roll() < this.ways.replies.quick) return this.ways.blows.quick
		return this.dice.roll() < this.ways.replies.wide ? this.ways.blows.wide : this.ways.blows.high
	}

	// From further off it comes in with the blow instead of walking up to a blade.
	private comesIn(range: number, to: number) {
		const comes = this.ways.comes
		if (range <= comes.range[0] || range >= comes.range[1] || this.heat <= comes.heat) return false
		if (this.dice.roll() >= DT * (this.heat > 1.5 ? comes.eager : comes.often)) return false
		this.chase(range, 0.9)
		this.me.faceTo(to)
		return true
	}

	private walk(range: number, to: number, nth: number) {
		if (this.t > this.wait) {
			const chance = this.dice.roll()
			if (this.dice.roll() < this.ways.walks.turns) this.side = -this.side
			this.set(moodFor(range, chance), this.draw(this.ways.walks.waits))
		}
		const pace = nth > 0 && !this.me.foe.dead ? this.waits(range, nth) : this.pace(range)
		const ahead = range < 1.35 ? -1 : pace.ahead
		const s = exactSin(to)
		const c = exactCos(to)
		this.me.want.put(s * ahead + c * pace.aside, 0, c * ahead - s * pace.aside)
		this.detour.bend(this.me, DT)
		if (ahead > 2.6) this.me.faces = false
		else this.me.faceTo(to)
	}

	private waits(range: number, nth: number) {
		const at = 3.5 + 0.45 * nth
		return {ahead: range > at + 1.5 ? 3.1 : clamp((range - at) * 1.2, -1.2, 1.35), aside: this.side * 0.8}
	}

	private pace(range: number) {
		if (this.me.foe.dead) return {ahead: range < 3.6 ? -0.8 : 0, aside: 0.3 * this.side}
		if (this.mood === MOOD.come || range > 4) {
			if (range > 4.6) return {ahead: 3.1, aside: 0}
			return {ahead: range > 1.9 ? 1.35 : 0, aside: 0}
		}
		if (this.mood === MOOD.ring) {
			return {ahead: clamp((range - this.ways.near) * 1.2, -0.9, 0.9), aside: this.side * 1.15}
		}
		if (this.mood === MOOD.back) return {ahead: range < this.ways.near + 0.9 ? -1.1 : 0, aside: this.side * 0.5}
		return {ahead: 0, aside: 0}
	}

	override keep(tape: Tape) {
		super.keep(tape)
		this.up = tape.flag({on: this.up})
	}
}
