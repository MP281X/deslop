// The mind of an enemy. It sees late, guesses, and remembers what the other likes to do.
import {Array, Function, Number, Option, String} from 'effect'

import type {Act} from './act.ts'
import {exactCos, exactSin} from './exact.ts'
import type {Fighter} from './fighter.ts'
import {clamp, isFiniteNumber, larger, smaller} from './math.ts'
import {DT, MOOD, Mind} from './mind.ts'
import type {Roll, Shies, Ways} from './mind.ts'
import type {Tape} from './tape.ts'

// Metres a second to a side, by its mood.
const ASIDE: Readonly<Record<number, number>> = {[MOOD.back]: 0.5, [MOOD.come]: 0, [MOOD.ring]: 1.15, [MOOD.still]: 0}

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

function paceFor(range: number) {
	if (range > 4.6) return 3.1
	return range > 1.9 ? 1.35 : 0
}

export class FoeMind extends Mind<FoeWays> {
	// Getting up, it has made up its mind.
	up = false

	// Under a roof nothing comes from high up.
	private below(move: string) {
		return move === this.ways.blows.high && this.me.contact.roofed() ? this.ways.blows.quick : move
	}

	private begin(name: string, rate: number) {
		// After a loaded blow it answers in kind more often: with one that throws out of loading.
		const kind = name === this.ways.blows.quick && this.was === 'heavy' && this.dice.roll() < 0.95
		const other = this.range > 2.2 ? this.ways.blows.high : this.ways.blows.wide
		this.me.strike(this.below(kind ? other : name))
		this.me.act.reach = clamp((this.range - 1.5) / this.me.act.def.lunge.far, 0.3, 1)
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

	private chase(rate = 0.95, range = this.range) {
		const move = this.dice.roll() < 0.7 ? this.ways.blows.quick : this.ways.blows.wide
		this.attack(move, rate + this.dice.roll() * 0.1)
		const far = this.me.kind.motions[this.order.move]?.lunge.far ?? 1
		const reach = clamp((range - 0.4) / far, 0.7, 1.9)
		if (this.table.notice > 0) this.order.reach = reach
		else this.me.act.reach = reach
		this.hardens(0.35)
		this.habit *= 0.75
		this.me.faceTo(this.to)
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

	protected engage() {
		// Who comes down has to find his feet first.
		if (this.me.alt > 0.05) {
			this.wary = true
			this.heat = 0
		}
		this.notice()
		if (this.punish() || this.fedUp() || this.getUp()) {
			this.me.faceTo(this.to)
			return
		}
		if (this.me.act.name !== 'fall') this.up = false
		if (this.me.act.on) this.during()
		else if (this.meetsLoad()) this.me.faceTo(this.to)
		else if (!this.followThrough() && !this.steps()) this.fight()
	}

	// Into the moment in which he loads or is spent.
	private steps() {
		if (!this.seizes()) return false
		this.chase()
		return true
	}

	private during() {
		const act: Act = this.me.act
		if (isFiniteNumber(act.def.track) && act.t < act.def.track) this.me.faceTo(this.to)
		// Struck, it strikes back soon.
		if (act.name === 'hurt') this.heat = larger(this.heat, 1)
	}

	private get opening() {
		if (this.me.alt > 0 || this.range >= 3.4 || this.me.foe.dead) return false
		if (this.me.act.on) return this.me.act.name === 'hurt' && this.me.act.t > 0.1
		return this.news === 'dodge' || String.includes(this.news, 'cut') || this.me.bore
	}

	// It has seen this three times: a cut, and off by a dash. The next cut is answered while it still hurts, by a blow
	// whose step goes to where that dash ends. Or he is met on his way back in, by a blow that comes when his cut is spent.
	private punish() {
		if (this.habit <= this.ways.known || !this.turn) return false
		if (this.opening) {
			this.chase()
			return true
		}
		const him: Fighter = this.me.foe
		if (this.me.act.on || him.act.on || this.range <= 2.4 || this.range >= 4.6) return false
		if (him.velocity.x * exactSin(this.to) + him.velocity.z * exactCos(this.to) >= -2.5) return false
		this.chase(0.72, 3)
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
		if (this.me.enough || chance < this.ways.fedUp.hops || !this.turn) {
			this.hopBack(1.4)
			this.keepsOff(this.ways.fedUp.waits)
			this.heat = 0.6
			return
		}
		const other = chance < this.ways.fedUp.wide ? this.ways.blows.wide : this.ways.blows.high
		this.attack(chance < this.ways.fedUp.quick ? this.ways.blows.quick : other, 1.25)
		this.me.steel = 1
	}

	// Getting up it does not wait for what comes next: it is off to a side at once, or comes up with a blow.
	private getUp() {
		const act: Act = this.me.act
		if (this.up || act.name !== 'fall' || act.t < act.def.free || this.range >= this.ways.getsUp.range) return false
		this.up = true
		if (this.dice.roll() < this.ways.getsUp.off) {
			this.hop(Math.PI + this.flip() * (0.3 + this.dice.roll() * 0.8))
			this.keepsOff(this.ways.getsUp.waits)
			this.heat = 0.5
			return true
		}
		if (!this.turn) return false
		this.attack(this.ways.blows.quick, 1.15)
		this.me.steel = larger(this.me.steel, 0.5)
		return true
	}

	// It does not know that the other loads, and goes on with what it was about to do. One time in four it notices, half a
	// second after it is plainly to be seen, never twice in a row: it steps back until the blow is spent, or breaks it.
	private meetsLoad() {
		const heavy = this.me.foe.act.name === 'heavy'
		if (!heavy || this.me.foe.act.let) {
			const dodges = heavy && this.dodgesLoad()
			if (this.load > 0) this.wary = this.load > 9
			this.load = 0
			return dodges
		}
		if (this.load < 8 && this.notesLoad()) return true
		if (this.load <= 9 || this.range >= 5) return false
		this.walks(-2.2)
		return true
	}

	private notesLoad() {
		this.load += DT
		if (this.load <= this.ways.loading.after || this.range >= 5 || this.me.foe.dead) return false
		this.load = !this.wary && this.dice.roll() < this.ways.loading.notes ? 10 : 8.5
		if (this.load <= 9) return false
		if (this.dice.roll() < this.ways.loading.breaks && this.turn) this.chase()
		else this.hopBack(0.8)
		return true
	}

	// It sees the loaded blow come, and now and then its dash is in time. Not after it has got out of the last one.
	private dodgesLoad() {
		if (this.load <= 0 || this.load >= 9 || this.wary || this.me.foe.act.struck || this.range >= 4) return false
		if (this.dice.roll() >= this.ways.loading.dodges) return false
		this.load = 0
		this.wary = true
		this.heat = 2
		this.hopAside(this.ways.loading.aside)
		return true
	}

	// When a partner has just spent his swing, step in behind it without
	// taking his space. A parry leaves the same opening.
	private followThrough() {
		if (this.isDown || this.me.alt > 0 || this.range >= 5) return false
		if (!Array.some(this.allies, mind => Number.between(mind.spent, {maximum: 0.6, minimum: 0}))) return false
		if (!this.me.clear()) return false
		if (this.withAnother()) return true
		this.me.faceTo(this.to)
		if (this.range < 4.2 && this.turn) this.attack(this.ways.blows.quick, 0.9)
		else this.heads(clamp(2 * (this.range - 2.85), 0, 2.4), this.side * 0.42)
		return true
	}

	// Impatient, but not over somebody who lies there or whom it cannot reach.
	private grow() {
		const pace = this.range < this.ways.near + 0.5 ? this.ways.heat.near : this.ways.heat.far
		this.heat += DT * (this.crowd > 0 ? this.ways.heat.crowd : pace)
		if (this.isDown || !this.me.clear()) this.heat = smaller(this.heat, 0.4)
	}

	private fight() {
		const nth = this.rank()
		this.grow()
		if (this.joinsIn()) return
		this.may = this.turn && !this.isDown
		if (this.leapsOff(this.ways.shies, 1.1, this.ways.shifts.waits)) return
		if (this.may && (this.intoSpent() || this.afterDash())) return
		if (this.strikes(nth) || this.shifts() || this.comesIn()) return
		this.walk(nth)
	}

	private joinsIn() {
		return this.range < this.ways.near + 0.8 && !this.isDown && this.me.clear() && this.withAnother()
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

	private strikes(nth: number) {
		const reach = this.ways.near + 0.8 + (nth > 0 ? 1.4 : 0)
		if (!this.turn || this.range >= reach || this.heat <= this.draw(this.ways.heat.strikes)) return false
		const picks = this.ways.picks
		// Whoever hops about is met from above.
		if (this.me.foe.alt > 0.3 || (this.range > picks.from && this.dice.roll() < picks.high)) {
			this.attack(this.ways.blows.high)
		} else {
			this.attack(this.dice.roll() < picks.wide ? this.ways.blows.wide : this.ways.blows.quick)
		}
		return true
	}

	// Never long in one place before a blade.
	private shifts() {
		if (this.range >= this.ways.near + 0.5 || this.me.foe.dead) return false
		if (this.dice.roll() >= DT * this.ways.shifts.often) return false
		this.hopAside(this.ways.shifts.aside)
		this.keepsOff(this.ways.shifts.waits)
		return true
	}

	// A blow into what the other has just spent.
	private intoSpent() {
		const blow: Act = this.me.foe.act
		const heavy = blow.name === 'heavy'
		if (blow.struck || blow.t <= 0.5 || (!heavy && blow.name !== 'cut3')) return false
		if (heavy && this.range < 5 && this.dice.roll() < DT * 9) {
			this.chase()
			return true
		}
		if (this.range >= 3.2 || this.dice.roll() >= DT * 9) return false
		this.attack(this.ways.blows.quick)
		return true
	}

	private afterDash() {
		const replies = this.ways.replies
		const how = this.me.foe.wasted ? replies.wasted : replies
		if (this.news !== 'dodge' || this.range >= how.range || this.dice.roll() >= how.often) return false
		if (this.dice.roll() < replies.quick) this.attack(this.ways.blows.quick)
		else this.attack(this.dice.roll() < replies.wide ? this.ways.blows.wide : this.ways.blows.high)
		return true
	}

	// From further off it comes in with the blow instead of walking up to a blade.
	private comesIn() {
		const comes = this.ways.comes
		if (!this.may || this.range <= comes.range[0] || this.range >= comes.range[1] || this.heat <= comes.heat) {
			return false
		}
		if (this.dice.roll() >= DT * (this.heat > 1.5 ? comes.eager : comes.often)) return false
		this.chase(0.9)
		return true
	}

	private walk(nth: number) {
		if (this.t > this.wait) {
			const chance = this.dice.roll()
			if (this.dice.roll() < this.ways.walks.turns) this.side = -this.side
			this.set(moodFor(this.range, chance), this.draw(this.ways.walks.waits))
		}
		const waits = nth > 0 && !this.me.foe.dead
		const pace = waits ? this.behind(3.5 + 0.45 * nth) : this.pace
		const on = this.range < 1.35 ? -1 : pace
		this.walks(on, this.side * (waits ? 0.8 : this.aside))
		if (on > 2.6) this.me.faces = false
		else this.me.faceTo(this.to)
	}

	// How fast towards him: as one who waits so far behind, and as the first.
	private behind(at: number) {
		return this.range > at + 1.5 ? 3.1 : clamp((this.range - at) * 1.2, -1.2, 1.35)
	}

	private get pace() {
		if (this.me.foe.dead) return this.range < 3.6 ? -0.8 : 0
		if (this.mood === MOOD.come || this.range > 4) return paceFor(this.range)
		if (this.mood === MOOD.ring) return clamp((this.range - this.ways.near) * 1.2, -0.9, 0.9)
		return this.mood === MOOD.back && this.range < this.ways.near + 0.9 ? -1.1 : 0
	}

	private get aside() {
		if (this.me.foe.dead) return 0.3
		return this.range > 4 ? 0 : (ASIDE[this.mood] ?? 0)
	}

	override keep(tape: Tape) {
		super.keep(tape)
		tape.keep(this, 'up')
	}
}
