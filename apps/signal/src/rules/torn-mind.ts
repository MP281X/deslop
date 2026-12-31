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

const QUARTER = Math.PI / 2

type Turn = {readonly mine: boolean}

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

	private sheet(to: number) {
		this.me.strike('sheet')
		this.me.tear.lies = to
		this.me.tear.fall.set(this.me.place)
		this.settleOver(this.me.act, 1)
		this.me.turnThin(0)
		this.announce()
		const event = this.table.chronicle.say('sheet', this.me, {
			along: new Vec(exactSin(to), 0, exactCos(to)),
			at: this.me.tear.fall
		})
		event.yaw = to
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
	private sky(range: number, to: number) {
		const him: Fighter = this.me.foe
		if (Math.abs(him.place.y - this.me.place.y) >= 1.2) return false
		if (this.me.contact.room(this.me.place, exactSin(to), exactCos(to), range + 1.2) < range + 0.6) return false
		return (
			Array.every([0.4, 0.8, 1.2, 1.6], far => this.behind(far, to) >= him.place.y - 0.45 * far - 0.3) &&
			!this.covered(range + 1.6, to)
		)
	}

	// The ground so far behind him.
	private behind(far: number, to: number) {
		const at: Vec = this.me.foe.place
		return this.me.ground.height(at.x + exactSin(to) * far, at.z + exactCos(to) * far, at.y + 0.4)
	}

	private covered(far: number, to: number) {
		const at: Vec = this.me.place
		const steps = Array.makeBy(Math.ceil(far * 2), step => step / 2)
		return Array.some(
			this.me.land.near(at.x, at.z, far + 1.5),
			solid =>
				solid.y1 > at.y + 2.2 &&
				Array.some(steps, step => {
					solid.gap(at.x + exactSin(to) * step, at.y + 3, at.z + exactCos(to) * step, this.out)
					return this.out.d < 1.1
				})
		)
	}

	// How fast it comes, open.
	private comes(range: number) {
		if (range > 6.5) return this.ways.pace
		if (range > this.ways.outer + 0.6) return 1.6
		return range < 2.4 ? -1.2 : 0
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

	protected engage(range: number, to: number) {
		this.frees({now: true})
		this.notice()
		const mine = this.mayStrike(this.ways.level) && this.me.clear()
		if (this.leavesLoad(range) || this.answersThird({mine}) || this.baits(range, {mine})) return
		if (this.me.act.on) this.during(this.me.act, range, to)
		else if (range < this.ways.seizes && this.seizes(range)) this.line()
		else this.moves(range, to, {mine})
	}

	private moves(range: number, to: number, turn: Turn) {
		const nth = this.rank(range)
		if (this.fedUp(turn)) return
		if (this.isDown) {
			this.waits(range, to)
			return
		}
		if (this.me.thin === 0 && this.shies(range, this.ways.shies)) {
			this.slides()
			return
		}
		if (turn.mine && this.strikes(range, to, nth)) return
		if (nth > 0 && range < 7) this.standsOut(range, to)
		else this.move(range, to, turn)
	}

	// It sees a loaded blow let go, and most times it is already a line.
	private leavesLoad(range: number) {
		if (!this.seesRelease() || this.me.act.on || this.me.thin !== 0 || this.me.alt > 0) return false
		if (range >= this.ways.release.range || this.dice.roll() >= this.ways.release.chance) return false
		this.slides()
		return true
	}

	// The third quick cut in a row meets a line, and then it has him.
	private answersThird(turn: Turn) {
		if (this.me.quick <= 2 || !turn.mine || (this.me.act.on && this.me.act.name !== 'hurt')) return false
		this.me.quick = 0
		if (this.dice.roll() >= this.ways.third.chance) return false
		this.line()
		this.hardens(this.ways.third.steel)
		return true
	}

	// A loading is met with a line: whoever lets go into it is had.
	private baits(range: number, turn: Turn) {
		const loading = this.ways.loading
		if (!this.seesLoading(loading.after)) return false
		const chance = this.dice.roll()
		if (this.me.act.on || range >= loading.range || chance >= loading.chance) return false
		if (turn.mine && chance < loading.strikes) this.line()
		else this.slides()
		return true
	}

	private during(act: Act, range: number, to: number) {
		if (String.startsWith(act.name, 'line')) {
			this.unfold(act, range, to)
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

	private unfold(act: Act, range: number, to: number) {
		const till = act.def.stretch[1]
		if (act.t < act.def.track) this.me.faceTo(to - (this.me.thin === 0 ? 1 : this.me.thin) * QUARTER)
		act.goesAt(this.pace(act))
		if (act.t > act.def.spin.from + 0.05) this.me.turnThin(0)
		const late = act.t < act.def.touch ? clamp((range - this.ways.line.opens) * 8, -2, 5.5) : 0
		const speed = act.t < till ? clamp((range - this.ways.line.opens - 0.5) * 5, -1.5, this.ways.drifts) : late
		this.me.want.put(exactSin(to) * speed, 0, exactCos(to) * speed)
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

	private fedUp(turn: Turn) {
		if (!this.snaps(this.ways.fedUp.steel)) return false
		if (this.dice.roll() < this.ways.fedUp.chance && turn.mine) this.line()
		else this.slides()
		return true
	}

	// He is down: it stands open, a little way off.
	private waits(range: number, to: number) {
		this.me.turnThin(0)
		this.me.faceTo(to)
		this.heat = smaller(this.heat, 0.3)
		if (range < 3) this.me.want.put(-exactSin(to) * 1.4, 0, -exactCos(to) * 1.4)
	}

	private get impatience() {
		if (this.crowd === 0) return 1
		return this.kin ? this.ways.heat.kin : this.ways.heat.others
	}

	private strikes(range: number, to: number, nth: number) {
		this.heat += DT * (range < 2.6 ? this.ways.heat.near : this.ways.heat.far) * this.impatience
		if (this.again) {
			this.again = false
			if (range < this.ways.again.range) {
				this.line()
				return true
			}
		}
		const stands = nth > 0 || (this.me.thin === 0 && this.t > 0.3)
		if (range >= this.ways.strikes || !stands || this.heat <= this.draw(this.ways.heat.strikes)) return false
		const sheet = this.ways.sheet
		if (range > sheet.from && this.dice.roll() < (this.crowd > 0 ? sheet.crowd : sheet.alone) && this.sky(range, to)) {
			this.sheet(to)
		} else {
			this.line()
		}
		return true
	}

	private go(x: number, z: number) {
		this.me.want.put(x, 0, z)
		this.detour.bend(this.me, DT)
	}

	// It opens after the slide even if the other is still fighting.
	private standsOut(range: number, to: number) {
		this.me.turnThin(this.mood === MOOD.ring && this.t < this.wait ? this.side : 0)
		this.me.faceTo(to - this.me.thin * QUARTER)
		const speed = clamp((range - this.ways.outer - 0.5) * 2, -2, 4)
		this.go(exactSin(to) * speed, exactCos(to) * speed)
	}

	private turnOver(range: number, turn: Turn) {
		if (this.t <= this.wait) return false
		const blow: Act = this.me.foe.act
		if (this.mood !== MOOD.ring) {
			this.slides()
		} else if (blow.name === 'heavy' && !blow.let && range < 4.5) {
			if (turn.mine) {
				this.line()
				return true
			}
		} else {
			this.opens()
		}
		return false
	}

	private move(range: number, to: number, turn: Turn) {
		if (this.crowd > 0 && this.mood === MOOD.still) this.me.turnThin(0)
		if (this.turnOver(range, turn)) return
		const s = exactSin(to)
		const c = exactCos(to)
		if (this.mood === MOOD.ring) {
			const ahead = clamp((range - this.ways.outer) * 0.9, -1, 1)
			const aside = this.side * Math.sqrt(1 - ahead * ahead * 0.8)
			this.go((s * ahead + c * aside) * this.ways.drifts, (c * ahead - s * aside) * this.ways.drifts)
			this.me.faceTo(to - this.side * QUARTER)
			if (this.detour.isStuck) this.side = -this.side
			return
		}
		const sway = exactSin(this.me.time * 1.7) * 0.5
		const speed = this.comes(range)
		this.go(s * speed + c * sway, c * speed - s * sway)
		this.me.faceTo(to)
	}
}
