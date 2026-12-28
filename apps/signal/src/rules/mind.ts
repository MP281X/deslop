// What every enemy's mind has: it sees late, guesses, says what it is about to do and waits for its turn.
import {Array, Number, Option, Schema, String, pipe} from 'effect'

import {Approach} from './approach.ts'
import {wordOf} from './body.ts'
import type {Chronicle} from './events.ts'
import {exactAtan2, exactCos, exactExp, exactHypot, exactSin} from './exact.ts'
import type {Fighter} from './fighter.ts'
import {larger, smaller, wrap} from './math.ts'
import type {Tape} from './tape.ts'
import {Vec} from './vector.ts'
import {HZ} from './wire.ts'

// Seconds a second swordsman leaves after the first blade passes.
const DELAY = 0.24
// Metres a second on its way back to its post.
const STROLL = 1.9
// What it does while it does not strike.
export const MOOD = {back: 2, come: 0, ring: 1, still: 3} as const

export const DT = 1 / HZ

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

	get isStuck() {
		return this.stuck > 0.2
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
export class Order {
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

// How enemies meet a friend.
export const Manner = Schema.Literals(['still', 'guard', 'fight'])

export type Table = {
	readonly chronicle: Chronicle
	readonly hunting: (foe: number, friend: number) => boolean
	readonly manner: typeof Manner.Type
	readonly minds: readonly Mind[]
	// Steps between an announcement and its blow.
	readonly notice: number
}

export abstract class Mind {
	protected readonly dice: Dice
	protected readonly me: Fighter
	protected readonly table: Table
	readonly approach: Approach
	protected heard = 0
	protected shunned = false
	protected openingIn = 0
	protected hops = 0
	protected hopped = -9
	protected readonly detour = new Detour()
	protected readonly order = new Order()
	// Where it stands while nobody is on its ground.
	private readonly post = new Vec()

	protected mood: number = MOOD.come
	protected t = 0
	protected wait = 0.4
	protected side = 1
	protected heat = 0
	// The others who are after the same one.
	protected crowd = 0
	// How well it knows a habit, how long it has seen him load, and whether it has just got out of something.
	protected habit = 0
	protected load = 0
	protected wary = false
	// The last move it saw, and what of it it has still to take in.
	protected seen = -1
	protected was = ''
	protected answer = ''
	protected answerIn = 0
	protected news = ''

	constructor(me: Fighter, table: Table, dice: Dice, pace: number) {
		this.me = me
		this.table = table
		this.dice = dice
		this.approach = new Approach(me, dice, table.chronicle, pace)
		this.post.set(me.place)
	}

	// Whether it steps in behind the spent swing of its own kind.
	protected abstract readonly pairs: boolean
	protected abstract carryOut(order: Order): void
	protected abstract engage(range: number, to: number): void

	// On a way round it does not grow impatient.
	protected goesRound() {
		this.heat = Number.min(this.heat, 0.5)
	}

	get target() {
		return this.order.active && this.table.hunting(this.me.slot, this.order.target) ? this.order.target : -1
	}

	protected set(mood: number, wait: number) {
		this.mood = mood
		this.t = 0
		this.wait = wait
	}

	protected get allies() {
		return Array.filter(this.table.minds, mind => mind !== this && !mind.me.dead && mind.me.foe === this.me.foe)
	}

	get spent() {
		if (!String.isEmpty(this.me.act.def.warn)) return this.me.act.t - this.me.act.def.bite[1]
		return this.me.act.name === 'broken' || this.me.act.name === 'stagger' ? this.me.act.t : Infinity
	}

	// Whether another has to wait for it. The first enemy steps in behind the spent swing of one of his own.
	busyFor(other: Mind) {
		if (this.pairs && other.pairs && this.spent < DELAY) return true
		if (String.isEmpty(this.me.act.def.warn)) return this.order.active
		return this.me.act.t < this.me.act.def.bite[1] + (this.me.act.runs ? 0 : 0.05)
	}

	protected get fights() {
		return this.table.manner === 'fight'
	}

	// Several on one do not all strike together: the next only when the first has gone through.
	protected turn() {
		return this.fights && !Array.some(this.allies, mind => mind.busyFor(this))
	}

	// How many of them are nearer: whoever is not the first waits further out, at a side of its own.
	protected rank(range: number) {
		const allies = this.allies
		this.crowd = allies.length
		return Array.countBy(allies, mind => mind.me.range < range)
	}

	protected hop(dir: number) {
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
		return this.sidesteps(wrap(to + (wrap(to - hero.yaw) > 0 ? 1.57 : -1.57) - this.me.yaw), to + Math.PI)
	}

	// Out of the way of a crescent that comes from further off.
	protected sidesteps(dir: number, back: number) {
		this.hop(dir)
		this.me.faceTo(back)
		return true
	}

	protected seizes(range: number, uses = 0.9) {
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
		if (this.openingIn === 0) this.openingIn = this.dice.roll() < uses ? 0.08 + this.dice.roll() * 0.2 : -1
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

	protected commit(move: string, start: number, rate: number) {
		this.order.set(move, this.me.foe.slot, start, rate)
		const event = this.table.chronicle.say('plan', this.me, {move})
		event.start = start
		event.rate = rate
		this.me.forget()
	}

	protected cancel() {
		if (!this.order.active) return
		const event = this.table.chronicle.say('unplan', this.me, {move: this.order.move})
		event.target = this.order.target
		this.order.active = false
	}

	// Who left is nobody's target any more.
	forget(slot: number) {
		if (this.order.target === slot) this.order.target = -1
	}

	protected bitesAt() {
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
			if (this.order.start === this.table.chronicle.tick) this.carryOut(this.order)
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

	// After the step: is what it announced over, or was it thrown out of it?
	settle() {
		const gone = this.table.chronicle.tick - this.order.start
		if (!this.order.active || gone < 0 || this.me.act.name === this.order.move) return
		if (gone < this.bitesAt() * HZ) this.cancel()
		else this.order.active = false
	}

	protected think() {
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
			if (this.approach.can && this.approach.following) this.goesRound()
			return
		}
		if (this.shuns(range)) return
		this.engage(range, to)
	}
	// What the other just began is noticed a little later, never at once.
	protected notice() {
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

	// Once it has had enough, and then harder to throw out of what it answers with.
	protected snaps(steel: number) {
		if (!this.me.bore && !this.me.enough) return false
		this.me.bore = false
		this.me.enough = false
		this.me.steel = larger(this.me.steel, steel)
		return true
	}

	protected flip() {
		return this.dice.roll() < 0.5 ? 1 : -1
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
		this.wary = tape.flag({on: this.wary})
	}
}
