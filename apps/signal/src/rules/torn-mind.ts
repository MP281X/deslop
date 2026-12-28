// Torn paper stands open and sways, slides off as a line and opens again elsewhere. Two questions: whether he can hold
// his blow until it opens, and whether he runs forward, under what falls on him.
import {Array, String} from 'effect'

import type {Act} from './act.ts'
import {exactCos, exactHypot, exactSin} from './exact.ts'
import type {Fighter} from './fighter.ts'
import {clamp, larger, smaller} from './math.ts'
import {DT, MOOD, Mind} from './mind.ts'
import type {Dice, Table} from './mind.ts'
import {Way} from './solid.ts'
import type {Tape} from './tape.ts'
import {Vec} from './vector.ts'

// Metres a second as a line, and open and far from him.
const DRIFTS = 6.4
const WALKS = 3.6
// Metres from him at which it opens after a slide, and at which it opens to strike.
const OUTER = 3.7
const REACHES = 1.8
// How impatient a blow leaves it, and somebody near makes it every second.
const HATES = 1.6
const QUARTER = Math.PI / 2

type Turn = {readonly mine: boolean}

// How fast it comes, open.
function comes(range: number) {
	if (range > 6.5) return WALKS
	if (range > OUTER + 0.6) return 1.6
	return range < 2.4 ? -1.2 : 0
}

export class TornMind extends Mind {
	protected readonly pairs = false
	// Another blow follows the one before.
	private again = false
	// Whether it was free to do anything of its own in this step.
	private free = false
	private readonly out = new Way()

	constructor(me: Fighter, table: Table, dice: Dice) {
		super(me, table, dice, WALKS)
		this.set(MOOD.still, 0.5)
	}

	// Which side it will open to, seen from it: 1 its right, -1 its left.
	private line(side = this.flip()) {
		this.me.strike(side > 0 ? 'line0' : 'line1')
		// Seconds it waits as a line.
		this.me.act.reaches((0.4 + 0.6 * this.dice.roll()) * (this.crowd > 0 ? 0.85 : 1))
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

	private slides(side = this.flip()) {
		this.side = side
		this.me.turnThin(side)
		this.set(MOOD.ring, 0.34 + 0.34 * this.dice.roll())
	}

	private opens() {
		this.me.turnThin(0)
		this.set(MOOD.still, (0.7 + 0.9 * this.dice.roll()) / (1 - 0.35 * this.me.tired))
	}

	protected carryOut() {
		this.line()
	}

	// It does not leap out of the way of a crescent: it lets it pass as a line.
	protected override sidesteps() {
		this.slides()
		return true
	}

	private frees(state: {readonly now: boolean}) {
		this.free = state.now
	}

	// On its way round something, dead or left alone, it is no line.
	override decide() {
		this.frees({now: false})
		super.decide()
		if (!this.free && !String.startsWith(this.me.act.name, 'line')) this.me.turnThin(0)
	}

	protected engage(range: number, to: number) {
		this.frees({now: true})
		this.notice()
		const him: Fighter = this.me.foe
		const down = him.dead || him.act.def.lying
		const mine = !down && Math.abs(him.place.y - this.me.place.y) < 1.6 && this.turn() && this.me.clear()
		if (this.leavesLoad(range) || this.answersThird({mine}) || this.baits(range, {mine})) return
		if (this.me.act.on) this.during(this.me.act, range, to)
		else if (range < 5 && this.seizes(range)) this.line()
		else this.moves(range, to, {down, mine})
	}

	private moves(range: number, to: number, turn: Turn & {readonly down: boolean}) {
		const nth = this.rank(range)
		if (this.fedUp(turn)) return
		if (turn.down) {
			this.waits(range, to)
			return
		}
		if (String.includes(this.news, 'cut') && range < 2.7 && this.me.thin === 0 && this.dice.roll() < 0.35) {
			this.slides()
			return
		}
		if (turn.mine && this.strikes(range, to, nth)) return
		if (nth > 0 && range < 7) this.standsOut(range, to)
		else this.move(range, to, turn)
	}

	// It sees a loaded blow let go, and most times it is already a line.
	private leavesLoad(range: number) {
		const blow: Act = this.me.foe.act
		if (blow.name !== 'heavy') this.load = 0
		if (blow.name !== 'heavy' || !blow.let || this.load > 1 || blow.struck) return false
		this.load = 2
		if (this.me.act.on || this.me.thin !== 0 || this.me.alt > 0 || range >= 4 || this.dice.roll() >= 0.85) return false
		this.slides()
		return true
	}

	// The third quick cut in a row meets a line, and then it has him.
	private answersThird(turn: Turn) {
		if (this.me.quick <= 2 || !turn.mine || (this.me.act.on && this.me.act.name !== 'hurt')) return false
		this.me.quick = 0
		if (this.dice.roll() >= 0.75) return false
		this.line()
		this.me.steel = larger(this.me.steel, 0.3)
		this.me.bore = false
		this.me.enough = false
		return true
	}

	// A loading is met with a line: whoever lets go into it is had.
	private baits(range: number, turn: Turn) {
		const blow: Act = this.me.foe.act
		if (blow.name !== 'heavy' || blow.let || this.load > 0 || blow.held <= 0.1 + this.dice.roll() * 0.5) return false
		this.load = 1
		const chance = this.dice.roll()
		if (this.me.act.on || range >= 5 || chance >= 0.92) return false
		if (turn.mine && chance < 0.6) this.line()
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
			if (act.name === 'hurt') this.heat = larger(this.heat, HATES)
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
		const late = act.t < act.def.touch ? clamp((range - REACHES) * 8, -2, 5.5) : 0
		const speed = act.t < till ? clamp((range - REACHES - 0.5) * 5, -1.5, DRIFTS) : late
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
		this.again = this.dice.roll() < 0.38
		// Wide open for a second, but not for a loaded blow that it sees coming.
		if (this.me.foe.act.name !== 'heavy' || this.dice.roll() >= 0.6) return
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
		if (!this.snaps(0.3)) return false
		if (this.dice.roll() < 0.5 && turn.mine) this.line()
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
		return Array.some(this.allies, mind => mind instanceof TornMind) ? 0.75 : 2.2
	}

	private strikes(range: number, to: number, nth: number) {
		this.heat += DT * (range < 2.6 ? HATES : 0.8) * this.impatience
		if (this.again) {
			this.again = false
			if (range < 5) {
				this.line()
				return true
			}
		}
		const stands = nth > 0 || (this.me.thin === 0 && this.t > 0.3)
		if (range >= 6.4 || !stands || this.heat <= 0.5 + this.dice.roll() * 1.33) return false
		if (range > 1.7 && this.dice.roll() < (this.crowd > 0 ? 0.25 : 0.42) && this.sky(range, to)) this.sheet(to)
		else this.line()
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
		const speed = clamp((range - OUTER - 0.5) * 2, -2, 4)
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
			const ahead = clamp((range - OUTER) * 0.9, -1, 1)
			const aside = this.side * Math.sqrt(1 - ahead * ahead * 0.8)
			this.go((s * ahead + c * aside) * DRIFTS, (c * ahead - s * aside) * DRIFTS)
			this.me.faceTo(to - this.side * QUARTER)
			if (this.detour.isStuck) this.side = -this.side
			return
		}
		const sway = exactSin(this.me.time * 1.7) * 0.5
		const speed = comes(range)
		this.go(s * speed + c * sway, c * speed - s * sway)
		this.me.faceTo(to)
	}

	override keep(tape: Tape) {
		super.keep(tape)
		this.again = tape.flag({on: this.again})
	}
}
