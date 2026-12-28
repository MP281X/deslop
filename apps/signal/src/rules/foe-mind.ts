// The mind of an enemy. It sees late, guesses, and remembers what the other likes to do.
import {Array, Number, Option, String, pipe, Schema} from 'effect'

import {Approach} from './approach.ts'
import {wordOf} from './body.ts'
import type {Chronicle} from './events.ts'
import {exactAtan2, exactCos, exactExp, exactHypot, exactSin} from './exact.ts'
import type {Fighter} from './fighter.ts'
import {clamp, isFiniteNumber, larger, smaller, wrap} from './math.ts'
import type {Tape} from './tape.ts'
import {Vec} from './vector.ts'
import {HZ} from './wire.ts'

// Metres it keeps to while it circles.
const NEAR = 2.5
// Seconds a second swordsman leaves after the first blade passes.
const DELAY = 0.24
// How fast it grows impatient before a blade, and further off; how impatient a blow leaves it.
const PRESS = 0.6
// Blows begun from further off, and dashes aside, each a second.
const COMES = 1.5
// Getting up, how often it is off to a side at once.
const OFF = 0.45
// A loaded blow: how often it notices the loading; how often, standing free, its dash is in time; how often it answers
// one with a blow that throws out of loading.
const NOTES = 0.45
// How often it has to see a cut and a dash off before it knows the habit.
const KNOWN = 2.1
// What it does while it does not strike.
const MOOD = {back: 2, come: 0, ring: 1, still: 3} as const

// Metres a second on its way back to its post.
const STROLL = 1.9

const DT = 1 / HZ

// Everybody rolls its own dice: a phone that is not sent a distant enemy rolls the same for the ones it has.
export class Dice {
	private state: number

	constructor(seed: number) {
		this.state = seed % 2_147_483_648
	}

	roll() {
		this.state = (this.state * 1_103_515_245 + 12_345) % 2_147_483_648
		return this.state / 2_147_483_648
	}

	keep(tape: Tape) {
		this.state = tape.num(this.state)
	}
}

// What stands in the way is gone round, by the side that is nearer, and that side is kept a while.
class Detour {
	private left = 0
	private side = 0
	private stuck = 0
	private x = 0
	private z = 0

	bend(me: Fighter, dt: number) {
		const x: number = me.want.x
		const z: number = me.want.z
		const speed = exactHypot(x, z)
		if (speed < 0.05) return
		this.left -= dt
		pipe(
			me.contact.touches,
			Array.findFirst(touch => (x * touch.x + z * touch.z) / speed < -0.35),
			Option.map(wall => {
				this.meet(wall, x * -wall.z + z * wall.x)
				this.stuck = exactHypot(me.velocity.x, me.velocity.z) < 0.3 ? this.stuck + dt : 0
			})
		)
		if (this.left <= 0) return
		me.want.put((-this.z * this.side + this.x * 0.12) * speed, 0, (this.x * this.side + this.z * 0.12) * speed)
	}

	private meet(wall: {readonly x: number; readonly z: number}, aside: number) {
		if (this.left <= 0) {
			this.side = aside < 0 ? -1 : 1
		} else if (this.stuck > 0.25) {
			this.side *= -1
			this.stuck = 0
		}
		this.left = 0.7
		this.x = wall.x
		this.z = wall.z
	}

	keep(tape: Tape) {
		this.left = tape.num(this.left)
		this.side = tape.num(this.side)
		this.stuck = tape.num(this.stuck)
		this.x = tape.num(this.x)
		this.z = tape.num(this.z)
	}
}

// What it has announced: which blow, at whom, from which step on, how fast and how far.
class Order {
	active = false
	move = 'sweep'
	rate = 1
	reach = 0
	start = -1
	target = -1

	set(move: string, target: number, start: number, rate: number) {
		this.active = true
		this.move = move
		this.rate = rate
		this.reach = 0
		this.start = start
		this.target = target
	}

	keep(tape: Tape) {
		this.active = tape.flag({on: this.active})
		this.move = wordOf(tape, this.move)
		this.rate = tape.num(this.rate)
		this.reach = tape.num(this.reach)
		this.start = tape.num(this.start)
		this.target = tape.num(this.target)
	}
}

function moodFor(range: number, chance: number) {
	if (range > 3.5) return MOOD.come
	if (chance < 0.55) return MOOD.ring
	if (chance < 0.75) return MOOD.come
	return chance < 0.9 ? MOOD.back : MOOD.still
}

// How enemies meet a friend.
export const Manner = Schema.Literals(['still', 'guard', 'fight'])

export type Table = {
	readonly chronicle: Chronicle
	readonly hunting: (foe: number, friend: number) => boolean
	readonly manner: typeof Manner.Type
	readonly minds: readonly FoeMind[]
	// Steps between an announcement and its blow.
	readonly notice: number
}

export class FoeMind {
	private readonly dice: Dice
	private readonly me: Fighter
	private readonly table: Table
	private readonly approach: Approach
	private heard = 0
	private shunned = false
	private openingIn = 0
	private hops = 0
	private hopped = -9
	private readonly detour = new Detour()
	private readonly order = new Order()
	// Where it stands while nobody is on its ground.
	private readonly post = new Vec()

	private mood: number = MOOD.come
	private t = 0
	private wait = 0.4
	private side = 1
	private heat = 0
	// The others who are after the same one.
	private crowd = 0
	// Getting up, it has made up its mind.
	private up = false
	// How well it knows a habit, how long it has seen him load, and whether it has just got out of something.
	private habit = 0
	private load = 0
	private wary = false
	// The last move it saw, and what of it it has still to take in.
	private seen = -1
	private was = ''
	private answer = ''
	private answerIn = 0
	private news = ''

	constructor(me: Fighter, table: Table, dice: Dice) {
		this.me = me
		this.table = table
		this.dice = dice
		this.approach = new Approach(me, dice, table.chronicle)
		this.post.set(me.place)
	}

	get target() {
		return this.order.active && this.table.hunting(this.me.slot, this.order.target) ? this.order.target : -1
	}

	private set(mood: number, wait: number) {
		this.mood = mood
		this.t = 0
		this.wait = wait
	}

	private get allies() {
		return Array.filter(this.table.minds, mind => mind !== this && !mind.me.dead && mind.me.foe === this.me.foe)
	}

	private get spent() {
		if (!String.isEmpty(this.me.act.def.warn)) return this.me.act.t - this.me.act.def.bite[1]
		return this.me.act.name === 'broken' || this.me.act.name === 'stagger' ? this.me.act.t : Infinity
	}

	get strikes() {
		if (this.spent < DELAY) return true
		if (String.isEmpty(this.me.act.def.warn)) return this.order.active
		return this.me.act.t < this.me.act.def.bite[1] + 0.05
	}

	private get fights() {
		return this.table.manner === 'fight'
	}

	// Several on one do not all strike together: the next only when the first has gone through.
	private turn() {
		return this.fights && !Array.some(this.allies, mind => mind.strikes)
	}

	// How many of them are nearer: whoever is not the first waits further out, at a side of its own.
	private rank(range: number) {
		const allies = this.allies
		this.crowd = allies.length
		return Array.countBy(allies, mind => mind.me.range < range)
	}

	private hop(dir: number) {
		this.hops = this.me.time - this.hopped < 2.5 ? Number.increment(this.hops) : 1
		if (this.hops > 2) {
			this.hops = 0
			return
		}
		this.hopped = this.me.time
		const far = this.me.kind.motions['hop']?.lunge.far ?? 0
		for (const offset of [0, 0.8, -0.8, 1.6, -1.6, 2.4, -2.4, 3.2]) {
			const angle = this.me.yaw + (dir + offset)
			if (this.me.contact.room(this.me.place, exactSin(angle), exactCos(angle), far) > far - 0.3) {
				this.me.start('hop', {dir: dir + offset})
				return
			}
		}
	}

	// He hears a falling blow or a body flying in on a rope before he can see it.
	private under() {
		const hero: Fighter = this.me.foe
		const d = this.me.range
		const y = hero.place.y + hero.alt - this.me.place.y
		const near = hero.velocity.x * (this.me.place.x - hero.place.x) + hero.velocity.z * (this.me.place.z - hero.place.z)
		const flies = hero.alt > 0.1 && d > 1 && near > 7.5 * d && Math.abs(y) < 3
		if (hero.dead || hero.alt <= 0 || (!flies && (y < 1.7 || hero.vy > 0))) {
			this.heard = 0
			return false
		}
		if (this.heard < 0) return false
		const t = flies ? (d * d) / near : (hero.vy + Math.sqrt(hero.vy * hero.vy + 40 * larger(0, y))) / 20
		const x = hero.place.x + hero.velocity.x * t - this.me.place.x
		const z = hero.place.z + hero.velocity.z * t - this.me.place.z
		if (
			t > 0.8 ||
			exactHypot(x, z) > 2.4 ||
			this.me.alt > 0 ||
			this.me.act.def.lying ||
			this.me.act.kneels ||
			this.me.act.name === 'hurt'
		) {
			return false
		}
		return this.answerFall(x, z, {flies})
	}
	private answerFall(x: number, z: number, flight: {readonly flies: boolean}) {
		if (this.heard === 0) this.heard = (0.2 + this.dice.roll() * 0.2) * (flight.flies ? 0.6 : 1)
		this.heard -= DT
		if (this.heard > 0) return false
		this.heard = -1
		const chance = this.dice.roll() + (flight.flies ? 0.3 : 0)
		if (chance < 0.62) {
			this.hop(wrap(exactAtan2(-x, -z) - this.me.yaw) + (this.dice.roll() - 0.5) * 1.2)
			return true
		}
		if (chance < 0.85) {
			this.me.steel = larger(this.me.steel, 0.7)
			this.me.faceTo(exactAtan2(x, z))
		}
		return false
	}

	private shuns(range: number) {
		const hero: Fighter = this.me.foe
		if (hero.act.name !== 'heavy' || !hero.act.let || hero.act.level <= 0.97) {
			this.shunned = false
			return false
		}
		if (this.shunned || range < 3.1 || range > 10.5 || hero.act.t > 0.4) return false
		this.shunned = true
		const to = hero.wayTo(this.me)
		if (
			this.me.act.on ||
			this.me.alt > 0 ||
			Math.abs(wrap(to - hero.yaw)) > 0.5 ||
			this.dice.roll() > (this.load > 9 ? 0.9 : 0.7)
		) {
			return false
		}
		this.hop(wrap(to + (wrap(to - hero.yaw) > 0 ? 1.57 : -1.57) - this.me.yaw))
		this.me.faceTo(to + Math.PI)
		return true
	}

	private seizes(range: number) {
		const act: Fighter['act'] = this.me.foe.act
		const loads = act.name === 'heavy' && !act.let && act.held > 0.15
		const recovers =
			(act.name === 'heavy' || act.name === 'cut2' || act.name === 'cut3') &&
			act.t > act.def.bite[1] &&
			act.t < act.def.free
		if (!this.fights || this.crowd === 0 || this.me.foe.dead || !(loads || recovers)) {
			this.openingIn = 0
			return false
		}
		if (this.openingIn === 0) this.openingIn = this.dice.roll() < 0.9 ? 0.08 + this.dice.roll() * 0.2 : -1
		if (this.openingIn > 0) this.openingIn = larger(1e-6, this.openingIn - DT)
		if (
			!Number.between(this.openingIn, {maximum: 1e-5, minimum: 0}) ||
			this.me.alt > 0 ||
			range > 5.5 ||
			!this.turn() ||
			!this.me.clear()
		) {
			return false
		}
		this.openingIn = -1
		return true
	}

	private begin(name: string, rate: number) {
		const range = this.me.range
		// After a loaded blow it answers in kind more often: with one that throws out of loading.
		const kind = name === 'sweep' && this.was === 'heavy' && this.dice.roll() < 0.95
		const other = range > 2.2 ? 'slam' : 'reap'
		const move = kind ? other : name
		this.me.strike(move === 'slam' && this.me.contact.roofed() ? 'sweep' : move)
		this.me.act.reach = clamp((range - 1.5) / this.me.act.def.lunge.far, 0.3, 1)
		this.me.act.rate = rate
		// Now and then a second one follows at once.
		this.heat = this.dice.roll() < 0.35 && this.crowd === 0 ? 2 : 0
	}

	private attack(name: string, rate = 0.86 + this.dice.roll() * 0.3) {
		const move = name === 'slam' && this.me.contact.roofed() ? 'sweep' : name
		if (this.table.notice > 0) {
			if (!this.order.active) this.commit(move, this.table.chronicle.tick + this.table.notice, rate)
			return
		}
		this.begin(move, rate)
		this.commit(this.me.act.name, this.table.chronicle.tick, rate)
	}

	private chase(range: number, rate = 0.95) {
		const move = this.dice.roll() < 0.7 ? 'sweep' : 'reap'
		this.attack(move, rate + this.dice.roll() * 0.1)
		const far = this.me.kind.motions[this.order.move]?.lunge.far ?? 1
		const reach = clamp((range - 0.4) / far, 0.7, 1.9)
		if (this.table.notice > 0) this.order.reach = reach
		else this.me.act.reach = reach
		this.me.steel = larger(this.me.steel, 0.35)
		this.me.bore = false
		this.me.enough = false
		this.habit *= 0.75
	}

	private commit(move: string, start: number, rate: number) {
		this.order.set(move, this.me.foe.slot, start, rate)
		const event = this.table.chronicle.say('plan', this.me, {move})
		event.start = start
		event.rate = rate
		this.me.forget()
	}

	private cancel() {
		if (!this.order.active) return
		const event = this.table.chronicle.say('unplan', this.me, {move: this.order.move})
		event.target = this.order.target
		this.order.active = false
	}

	// Who left is nobody's target any more.
	forget(slot: number) {
		if (this.order.target === slot) this.order.target = -1
	}

	private bitesAt() {
		return this.me.kind.motions[this.order.move]?.bite[0] ?? 0
	}

	decide() {
		if (
			this.order.active &&
			(this.me.dead || this.me.hook.towed || !this.table.hunting(this.me.slot, this.order.target) || !this.fights)
		) {
			if (!this.me.dead && this.me.act.name === this.order.move && this.me.act.t < this.bitesAt()) this.me.stop()
			this.cancel()
		}
		if (this.me.dead || this.table.manner === 'still') {
			this.me.want.put(0, 0, 0)
		} else if (this.me.foe.slot < 0) {
			this.goHome()
		} else if (this.order.active && this.order.start >= this.table.chronicle.tick) {
			this.me.want.put(0, 0, 0)
			if (this.order.start === this.table.chronicle.tick) this.carryOut()
		} else {
			this.think()
		}
	}

	// With nobody to fight it walks back to its post, and is whole again before long.
	private goHome() {
		this.me.want.put(0, 0, 0)
		this.me.hp = smaller(this.me.full, this.me.hp + this.me.full * 0.25 * DT)
		const x = this.post.x - this.me.place.x
		const z = this.post.z - this.me.place.z
		const far = exactHypot(x, z)
		if (far < 0.6 || this.me.act.on || this.me.alt > 0) return
		this.me.want.put((x / far) * STROLL, 0, (z / far) * STROLL)
		this.detour.bend(this.me, DT)
		this.me.faceTo(exactAtan2(this.me.want.x, this.me.want.z))
	}

	// Announced: no other answer now.
	private carryOut() {
		if (this.order.move === 'slam' && this.me.contact.roofed()) {
			this.cancel()
			return
		}
		const was: string = this.was
		this.was = ''
		this.begin(this.order.move, this.order.rate)
		this.was = was
		if (this.order.reach > 0) this.me.act.reach = this.order.reach
	}

	// After the step: is what it announced over, or was it thrown out of it?
	settle() {
		const gone = this.table.chronicle.tick - this.order.start
		if (!this.order.active || gone < 0 || this.me.act.name === this.order.move) return
		if (gone < this.bitesAt() * HZ) this.cancel()
		else this.order.active = false
	}

	private think() {
		this.habit *= exactExp(-DT / 7)
		this.t += DT
		this.me.want.put(0, 0, 0)
		const to = this.me.toward
		const range = this.me.range
		if (
			this.approach.watch(
				() => Array.map(this.allies, mind => mind.approach),
				() => this.under()
			)
		) {
			if (this.approach.can && this.approach.following) this.heat = smaller(this.heat, 0.5)
			return
		}
		if (this.shuns(range)) return
		this.engage(range, to)
	}
	private engage(range: number, to: number) {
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

	// What the other just began is noticed a little later, never at once.
	private notice() {
		const act: Fighter['act'] = this.me.foe.act
		if (this.me.foe.mark !== this.seen) {
			this.seen = this.me.foe.mark
			if (act.on) {
				this.answer = act.name
				this.answerIn = 0.15 + this.dice.roll() * 0.15
				if (act.name === 'dodge' && String.includes(this.was, 'cut')) this.habit += 1
				this.was = act.name
			}
		}
		this.news = ''
		if (String.isEmpty(this.answer)) return
		this.answerIn -= DT
		if (this.answerIn >= 0) return
		this.news = this.answer
		this.answer = ''
	}

	private get opening() {
		if (this.me.act.on) return this.me.act.name === 'hurt' && this.me.act.t > 0.1
		return this.news === 'dodge' || String.includes(this.news, 'cut') || this.me.bore
	}

	// It has seen this three times: a cut, and off by a dash. The next cut is answered while it still hurts, by a blow
	// whose step goes to where that dash ends. Or he is met on his way back in, by a blow that comes when his cut is spent.
	private punish(range: number, to: number) {
		if (this.habit <= KNOWN) return false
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
		if (this.me.enough || chance < 0.3 || !this.turn()) {
			this.hop(Math.PI + (this.dice.roll() - 0.5) * 1.4)
			this.set(MOOD.ring, 0.15 + this.dice.roll() * 0.3)
			this.heat = 0.6
			return
		}
		const other = chance < 0.9 ? 'reap' : 'slam'
		this.attack(chance < 0.8 ? 'sweep' : other, 1.25)
		this.me.steel = 1
	}

	private flip() {
		return this.dice.roll() < 0.5 ? 1 : -1
	}

	// Getting up it does not wait for what comes next: it is off to a side at once, or comes up with a blow.
	private getUp(range: number) {
		if (this.up || this.me.act.name !== 'fall' || this.me.act.t < this.me.act.def.free || range >= 3.4) return false
		this.up = true
		if (this.dice.roll() < OFF) {
			this.hop(Math.PI + this.flip() * (0.3 + this.dice.roll() * 0.8))
			this.set(MOOD.ring, 0.1 + this.dice.roll() * 0.2)
			this.heat = 0.5
			return true
		}
		if (!this.turn()) return false
		this.attack('sweep', 1.15)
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
		if (this.load <= 0.7 || range >= 5 || this.me.foe.dead) return false
		this.load = !this.wary && this.dice.roll() < NOTES ? 10 : 8.5
		if (this.load <= 9) return false
		if (this.dice.roll() < 0.3 && this.turn()) this.chase(range)
		else this.hop(Math.PI + (this.dice.roll() - 0.5) * 0.8)
		return true
	}

	private rests() {
		if (this.load > 0) this.wary = this.load > 9
		this.load = 0
	}

	// It sees the loaded blow come, and now and then its dash is in time. Not after it has got out of the last one.
	private dodgesLoad(range: number) {
		if (this.load <= 0 || this.load >= 9 || this.wary || this.me.foe.act.struck || range >= 4) return false
		if (this.dice.roll() >= 0.75) return false
		this.load = 0
		this.wary = true
		this.heat = 2
		this.hop(this.flip() * (1.5 + this.dice.roll() * 1.3))
		return true
	}

	// When a partner has just spent his swing, step in behind it without
	// taking his space. A parry leaves the same opening.
	private followThrough(range: number, to: number) {
		if (this.table.minds.length < 2 || this.isDown || this.me.alt > 0 || range >= 5 || !this.me.clear()) return false
		if (!Array.some(this.allies, mind => Number.between(mind.spent, {maximum: 0.6, minimum: 0}))) return false
		this.me.faceTo(to)
		if (range < 4.2 && this.turn()) {
			this.attack('sweep', 0.9)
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

	private get isDown() {
		return this.me.foe.dead || this.me.foe.act.def.lying
	}

	// Impatient, but not over somebody who lies there or whom it cannot reach.
	private grow(range: number) {
		const pace = range < NEAR + 0.5 ? PRESS : 0.44
		this.heat += DT * (this.crowd > 0 ? 0.9 : pace)
		if (this.isDown || !this.me.clear()) this.heat = smaller(this.heat, 0.4)
	}

	private fight(range: number, to: number) {
		const nth = this.rank(range)
		const near = range < NEAR + 0.5
		this.grow(range)
		const mine = this.fights && (this.crowd === 0 || this.turn())
		const may = mine && !this.isDown
		if (this.leaps(range, to) || (may && this.answers(range, to))) return
		if (mine && range < NEAR + 0.8 + (nth > 0 ? 1.4 : 0) && this.heat > 0.55 + this.dice.roll() * 6) {
			this.attack(this.pick(range))
			return
		}
		if (near && this.shifts(to)) return
		if (may && this.comesIn(range, to)) return
		this.walk(range, to, nth)
	}

	// Never long in one place before a blade.
	private shifts(to: number) {
		if (this.me.foe.dead || this.dice.roll() >= DT * 0.4) return false
		this.hopAside(this.flip() * (1.3 + this.dice.roll() * 1.2), to)
		return true
	}

	private pick(range: number) {
		if (range > 2.2 && this.dice.roll() < 0.45) return 'slam'
		return this.dice.roll() < 0.25 ? 'reap' : 'sweep'
	}

	private hopAside(dir: number, to: number) {
		this.hop(dir)
		this.me.faceTo(to)
		this.set(MOOD.ring, 0.2 + this.dice.roll() * 0.4)
	}

	// Out of a cut that has just begun, the sooner the less life it has.
	private leaps(range: number, to: number) {
		if (!String.includes(this.news, 'cut') || range >= 2.7) return false
		if (this.dice.roll() >= 0.3 + (this.me.hp < 40 ? 0.3 : 0)) return false
		this.hopAside(Math.PI + (this.dice.roll() - 0.5) * 1.1, to)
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
			this.attack('sweep')
			return true
		}
		const wasted = this.me.foe.wasted
		if (this.news !== 'dodge' || range >= (wasted ? 4.2 : 3.4) || this.dice.roll() >= (wasted ? 0.75 : 0.4)) {
			return false
		}
		this.attack(this.reply())
		return true
	}

	private reply() {
		if (this.dice.roll() < 0.55) return 'sweep'
		return this.dice.roll() < 0.6 ? 'reap' : 'slam'
	}

	// From further off it comes in with the blow instead of walking up to a blade.
	private comesIn(range: number, to: number) {
		if (range <= 3.1 || range >= 4.7 || this.heat <= 0.3) return false
		if (this.dice.roll() >= DT * (this.heat > 1.5 ? 20 : COMES)) return false
		this.chase(range, 0.9)
		this.me.faceTo(to)
		return true
	}

	private walk(range: number, to: number, nth: number) {
		if (this.t > this.wait) {
			const chance = this.dice.roll()
			if (this.dice.roll() < 0.3) this.side = -this.side
			this.set(moodFor(range, chance), 0.5 + this.dice.roll() * 1.3)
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
		if (this.mood === MOOD.ring) return {ahead: clamp((range - NEAR) * 1.2, -0.9, 0.9), aside: this.side * 1.15}
		if (this.mood === MOOD.back) return {ahead: range < NEAR + 0.9 ? -1.1 : 0, aside: this.side * 0.5}
		return {ahead: 0, aside: 0}
	}

	keep(tape: Tape) {
		this.detour.keep(tape)
		this.approach.keep(tape)
		this.heard = tape.num(this.heard)
		this.shunned = tape.flag({on: this.shunned})
		this.openingIn = tape.num(this.openingIn)
		this.hops = tape.num(this.hops)
		this.hopped = tape.num(this.hopped)
		this.order.keep(tape)
		tape.vec(this.post)
		this.mood = tape.num(this.mood)
		this.was = wordOf(tape, this.was)
		this.answer = wordOf(tape, this.answer)
		this.answerIn = tape.num(this.answerIn)
		this.crowd = tape.num(this.crowd)
		this.habit = tape.num(this.habit)
		this.heat = tape.num(this.heat)
		this.load = tape.num(this.load)
		this.seen = tape.num(this.seen)
		this.side = tape.num(this.side)
		this.t = tape.num(this.t)
		this.wait = tape.num(this.wait)
		this.up = tape.flag({on: this.up})
		this.wary = tape.flag({on: this.wary})
	}
}
