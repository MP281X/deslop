// Torn paper stands open and sways, slides off as a line and opens again elsewhere. Two questions: whether he can hold
// his blow until it opens, and whether he runs forward, under what falls on him.
import {Array, Option, String} from 'effect'

import type {Act} from './act.ts'
import {exactCos, exactHypot, exactSin} from './exact.ts'
import type {Fighter} from './fighter.ts'
import {clamp, larger, smaller} from './math.ts'
import {DT, MOOD, Mind} from './mind.ts'
import type {Errand, Roll, Shies, Third, Ways} from './mind.ts'
import {Way} from './solid.ts'
import {Vec} from './vector.ts'

// Metres behind him where the ground has to be even too.
const BEHIND = [0.4, 0.8, 1.2, 1.6]
const QUARTER = Math.PI / 2

export type TornWays = Ways & {
	// How often another blow follows the one before, and from how near.
	readonly again: {readonly chance: number; readonly range: number}
	// Metres a second as a line.
	readonly drifts: number
	readonly fedUp: {readonly chance: number; readonly steel: number}
	// How impatient it is before it strikes; how fast that grows near him, and further off; what one more of its own kind
	// makes of that, and what others do.
	readonly heat: {
		readonly far: number
		readonly kin: number
		readonly near: number
		readonly others: number
		readonly strikes: Roll
	}
	readonly level: number
	// Seconds it waits as a line before it opens at him, a share of them beside others, and from how near it does.
	readonly line: {readonly crowd: number; readonly opens: number; readonly waits: Roll}
	// How often it closes again in the middle of standing open, when it sees a blow being loaded.
	readonly lingers: number
	// A loading is met with a line: how soon it sees it, how often it does, and how often that line strikes.
	readonly loading: {readonly after: Roll; readonly chance: number; readonly range: number; readonly strikes: number}
	// Seconds it stands open.
	readonly opens: Roll
	// Metres from him at which it opens after a slide.
	readonly outer: number
	readonly release: {readonly chance: number; readonly range: number}
	readonly seizes: number
	// How often it falls over him as a sheet instead, alone and beside others, and from how far.
	readonly sheet: {readonly alone: number; readonly crowd: number; readonly from: number}
	readonly shies: Shies
	readonly slides: Roll
	// From how near it strikes at all.
	readonly strikes: number
	readonly third: Third
}

export class TornMind extends Mind<TornWays> {
	// Whether it was free to do anything of its own in this step.
	private free = false
	private readonly out = new Way()

	// Which side it will open to, seen from it: 1 its right, -1 its left.
	private line(side = this.flip()) {
		this.me.strike(side > 0 ? 'line0' : 'line1')
		// Seconds it waits as a line.
		this.me.act.reaches(this.draw(this.ways.line.waits) * (this.crowd > 0 ? this.ways.line.crowd : 1))
		this.me.turnThin(side)
		this.announce()
	}

	private announce() {
		this.heat = 0
		this.commit(this.me.act.name, this.table.chronicle.tick, this.me.act.rate)
	}

	private sheet() {
		this.me.strike('sheet')
		this.me.tear.lies = this.to
		this.me.tear.fall.set(this.me.place)
		this.settleOver(this.me.act, 1)
		this.me.turnThin(0)
		this.announce()
		const event = this.table.chronicle.say('sheet', this.me, {
			along: new Vec(exactSin(this.to), 0, exactCos(this.to)),
			at: this.me.tear.fall
		})
		event.yaw = this.to
		event.ms = this.me.act.def.touch * 1000
	}

	// Where it will come down: its hind edge just before him. That edge does not come back to him any more once he runs
	// under it; to the sides it goes along with him a little longer.
	private settleOver(act: Act, dt: number) {
		if (act.t > 1.2) return
		const s = exactSin(this.me.tear.lies)
		const c = exactCos(this.me.tear.lies)
		const him: Fighter = this.me.foe
		const x = him.place.x - this.me.place.x
		const z = him.place.z - this.me.place.z
		const fromX = this.me.tear.fall.x - this.me.place.x
		const fromZ = this.me.tear.fall.z - this.me.place.z
		const off = fromX * c - fromZ * s
		const ahead = act.t < 0.84 ? clamp(x * s + z * c + 1.25, 1.6, 6.6) : fromX * s + fromZ * c
		const aside = off + clamp(x * c - z * s - off, -dt * 8, dt * 8)
		this.me.tear.fall.put(
			this.me.place.x + s * ahead + c * aside,
			this.me.place.y,
			this.me.place.z + c * ahead - s * aside
		)
	}

	// The sky open over both, even ground under him, and a way to him.
	private get sky() {
		const him: Fighter = this.me.foe
		const s = exactSin(this.to)
		const c = exactCos(this.to)
		if (Math.abs(him.place.y - this.me.place.y) >= 1.2) return false
		if (this.me.contact.room(this.me.place, s, c, this.range + 1.2) < this.range + 0.6) return false
		const at: Vec = him.place
		return (
			Array.every(
				BEHIND,
				far => this.me.ground.height(at.x + s * far, at.z + c * far, at.y + 0.4) >= at.y - 0.45 * far - 0.3
			) && !this.covered(this.range + 1.6, s, c)
		)
	}

	private covered(far: number, s: number, c: number) {
		const at: Vec = this.me.place
		const steps = Array.makeBy(Math.ceil(far * 2), step => step / 2)
		return Array.some(
			this.me.land.near(at.x, at.z, far + 1.5),
			solid =>
				solid.y1 > at.y + 2.2 &&
				Array.some(steps, step => solid.gap(at.x + s * step, at.y + 3, at.z + c * step, this.out).d < 1.1)
		)
	}

	// How fast it comes, open.
	private get comes() {
		if (this.range > 6.5) return this.ways.pace
		if (this.range > this.ways.outer + 0.6) return 1.6
		return this.range < 2.4 ? -1.2 : 0
	}

	private slides(side = this.flip()) {
		this.side = side
		this.me.turnThin(side)
		this.set(MOOD.ring, this.draw(this.ways.slides))
	}

	private opens() {
		this.me.turnThin(0)
		this.set(MOOD.still, this.draw(this.ways.opens) / (1 - 0.35 * this.me.tired))
	}

	protected carryOut() {
		this.line()
	}

	private frees(state: {readonly now: boolean}) {
		this.free = state.now
	}

	// On its way round something, dead or left alone, it is no line.
	override decide(errand = Option.none<Errand>()) {
		this.frees({now: false})
		super.decide(errand)
		if (!this.free && !String.startsWith(this.me.act.name, 'line')) this.me.turnThin(0)
	}

	protected engage() {
		this.frees({now: true})
		this.notice()
		this.may = this.mayStrike(this.ways.level) && this.me.clear()
		if (this.leavesLoad() || this.answersThird() || this.baits()) return
		if (this.me.act.on) this.during(this.me.act)
		else if (this.range < this.ways.seizes && this.seizes()) this.line()
		else this.choose()
	}

	private choose() {
		const nth = this.rank()
		if (this.fedUp()) return
		if (this.isDown) this.waits()
		else if (this.me.thin === 0 && this.shies(this.ways.shies)) this.slides()
		else if (!this.may || !this.strikes(nth)) this.moves(nth)
	}

	// It sees a loaded blow let go, and most times it is already a line.
	private leavesLoad() {
		if (!this.seesRelease() || this.me.act.on || this.me.thin !== 0 || this.me.alt > 0) return false
		if (this.range >= this.ways.release.range || this.dice.roll() >= this.ways.release.chance) return false
		this.slides()
		return true
	}

	// The third quick cut in a row meets a line, and then it has him.
	private answersThird() {
		if (this.me.quick <= 2 || !this.may || (this.me.act.on && this.me.act.name !== 'hurt')) return false
		this.me.quick = 0
		if (this.dice.roll() >= this.ways.third.chance) return false
		this.line()
		this.hardens(this.ways.third.steel)
		return true
	}

	// A loading is met with a line: whoever lets go into it is had.
	private baits() {
		const loading = this.ways.loading
		if (!this.seesLoading(loading.after)) return false
		const chance = this.dice.roll()
		if (this.me.act.on || this.range >= loading.range || chance >= loading.chance) return false
		if (this.may && chance < loading.strikes) this.line()
		else this.slides()
		return true
	}

	private during(act: Act) {
		if (String.startsWith(act.name, 'line')) {
			this.unfold(act)
		} else if (act.name === 'sheet') {
			this.glide(act)
		} else {
			this.me.turnThin(0)
			if (act.name === 'hurt') this.heat = larger(this.heat, this.ways.heat.near)
			// It gets up as a line.
			if (act.name !== 'fall' || act.t < act.def.free || this.me.foe.dead) return
			this.me.stop()
			this.slides()
		}
	}

	private unfold(act: Act) {
		const till = act.def.stretch[1]
		if (act.t < act.def.track) this.me.faceTo(this.to - (this.me.thin === 0 ? 1 : this.me.thin) * QUARTER)
		act.goesAt(this.pace(act))
		if (act.t > act.def.spin.from + 0.05) this.me.turnThin(0)
		const off = this.range - this.ways.line.opens
		if (act.t < till) this.heads(clamp((off - 0.5) * 5, -1.5, this.ways.drifts))
		else if (act.t < act.def.touch) this.heads(clamp(off * 8, -2, 5.5))
		if (act.t > 1.6 && act.t <= 1.6 + DT) this.lingers()
	}

	// As a line it waits as long as it chose to, but not once a blade went through beside it.
	private pace(act: Act) {
		const [from, till] = act.def.stretch
		if (act.t < from) return 1 - 0.3 * this.me.tired
		if (act.t >= till) return 1
		return this.me.pierced ? 2 : (till - from) / act.reach
	}

	private lingers() {
		this.again = this.dice.roll() < this.ways.again.chance
		// Wide open for a second, but not for a loaded blow that it sees coming.
		if (this.me.foe.act.name !== 'heavy' || this.dice.roll() >= this.ways.lingers) return
		this.me.stop()
		this.slides()
	}

	private glide(act: Act) {
		const [from, till] = act.def.roams
		if (act.t >= till) return
		this.settleOver(act, DT)
		if (act.t < from + 0.3) this.me.faceTo(this.me.tear.lies)
		const left = larger(0.05, till - 0.08 - act.t)
		const x = (this.me.tear.fall.x - this.me.place.x) / left
		const z = (this.me.tear.fall.z - this.me.place.z) / left
		const speed = exactHypot(x, z)
		const share = speed > 9.5 ? 9.5 / speed : 1
		this.me.want.put(x * share, 0, z * share)
	}

	private fedUp() {
		if (!this.snaps(this.ways.fedUp.steel)) return false
		if (this.dice.roll() < this.ways.fedUp.chance && this.may) this.line()
		else this.slides()
		return true
	}

	// He is down: it stands open, a little way off.
	private waits() {
		this.me.turnThin(0)
		this.me.faceTo(this.to)
		this.heat = smaller(this.heat, 0.3)
		if (this.range < 3) this.heads(-1.4)
	}

	private get impatience() {
		if (this.crowd === 0) return 1
		return this.kin ? this.ways.heat.kin : this.ways.heat.others
	}

	private strikes(nth: number) {
		this.heat += DT * (this.range < 2.6 ? this.ways.heat.near : this.ways.heat.far) * this.impatience
		if (this.takesUp() && this.range < this.ways.again.range) {
			this.line()
			return true
		}
		const stands = nth > 0 || (this.me.thin === 0 && this.t > 0.3)
		if (this.range >= this.ways.strikes || !stands || this.heat <= this.draw(this.ways.heat.strikes)) return false
		if (this.falls()) this.sheet()
		else this.line()
		return true
	}

	private falls() {
		const chance = this.crowd > 0 ? this.ways.sheet.crowd : this.ways.sheet.alone
		return this.range > this.ways.sheet.from && this.dice.roll() < chance && this.sky
	}

	// It opens after the slide even if the other is still fighting.
	private standsOut() {
		this.me.turnThin(this.mood === MOOD.ring && this.t < this.wait ? this.side : 0)
		this.me.faceTo(this.to - this.me.thin * QUARTER)
		this.walks(clamp((this.range - this.ways.outer - 0.5) * 2, -2, 4))
	}

	// Open or as a line for long enough: whether it strikes instead.
	private turnsOver() {
		if (this.t <= this.wait) return false
		const blow: Act = this.me.foe.act
		const loads = blow.name === 'heavy' && !blow.let && this.range < 4.5
		if (this.mood !== MOOD.ring) this.slides()
		else if (!loads) this.opens()
		else if (this.may) this.line()
		return this.me.act.on
	}

	private moves(nth: number) {
		if (nth > 0 && this.range < 7) {
			this.standsOut()
			return
		}
		if (this.crowd > 0 && this.mood === MOOD.still) this.me.turnThin(0)
		if (this.turnsOver()) return
		if (this.mood === MOOD.ring) {
			this.rounds((this.range - this.ways.outer) * 0.9)
			this.me.want.scale(this.ways.drifts)
			this.me.faceTo(this.to - this.side * QUARTER)
			this.bends()
			return
		}
		this.walks(this.comes, exactSin(this.me.time * 1.7) * 0.5)
		this.me.faceTo(this.to)
	}
}
