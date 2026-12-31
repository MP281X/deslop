// What every enemy's mind has: it sees late, guesses, says what it is about to do and waits for its turn.
import {Array, Number, Option, Predicate, Schema, String, pipe} from 'effect'

import {Approach} from './approach.ts'
import type {Arena} from './encounter.ts'
import type {Chronicle} from './events.ts'
import {exactAtan2, exactCos, exactExp, exactHypot, exactSin} from './exact.ts'
import type {Fighter} from './fighter.ts'
import {clamp, isFiniteNumber, larger, smaller, wrap} from './math.ts'
import type {Flat} from './math.ts'
import {NOTHING} from './motion.ts'
import type {Motion} from './motion.ts'
import type {Tape} from './tape.ts'
import {Vec} from './vector.ts'
import {DT, HZ} from './wire.ts'

// Seconds a second swordsman leaves after the first blade passes.
const DELAY = 0.24
// Seconds it breathes at most once the way is free: mostly it steps right in, sometimes it lets him wait.
const BREATH = 1.7
// How often two of a kind strike in the same moment, so that one answer meets both.
const PAIR = 0.3
// Whoever flies at it is heard sooner than who falls on it, and it stays more often.
const FALLS = {later: 1, stays: 0}
const FLIES = {later: 0.6, stays: 0.3}
// Metres a second on its way back to its post.
// Nearer than this he leaves a lookout no time for his horn, further off the lookout waits.
const SIGNALS = {maximum: 18, minimum: 3.5}
export const STROLL = 1.9
// What it does while it does not strike.
export const MOOD = {back: 2, come: 0, ring: 1, still: 3} as const

// Everybody rolls its own dice: a phone that is not sent a distant enemy rolls the same for the ones it has.
export class Dice {
	state: number

	constructor(seed: number) {
		this.state = seed % 2_147_483_648
	}

	roll() {
		this.state = (this.state * 1_103_515_245 + 12_345) % 2_147_483_648
		return this.state / 2_147_483_648
	}

	keep(tape: Tape) {
		tape.keep(this, 'state')
	}
}

// What stands in the way is gone round, by the side that is nearer, and that side is kept a while.
class Detour {
	left = 0
	side = 0
	stuck = 0
	x = 0
	z = 0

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

	private meet(wall: Flat, aside: number) {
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
		tape.keep(this, 'left', 'side', 'stuck', 'x', 'z')
	}
}

// The blow it is in: which, at whom, from which step on and how fast.
export class Order {
	active = false
	move = 'sweep'
	rate = 1
	start = -1
	target = -1

	set(move: string, target: number, start: number, rate: number) {
		this.active = true
		this.move = move
		this.rate = rate
		this.start = start
		this.target = target
	}

	keep(tape: Tape, me: Fighter) {
		tape.keep(this, 'active')
		this.move = me.word(tape, this.move)
		tape.keep(this, 'rate', 'start', 'target')
	}
}

// Where somebody is to be while he has nobody to fight.
export type Errand = {readonly pace: number; readonly x: number; readonly z: number}

// At least the first, and by chance up to the second more: seconds mostly.
export type Roll = readonly [least: number, more: number]

// What a mind is told of its kind, beside what only its own sort of mind asks for.
export type Ways = {
	// Metres a second on its way to him.
	readonly pace: number
	// Whether it steps in behind the spent swing of its own kind.
	readonly pairs: boolean
	// What it does first, and for how long.
	readonly starts: {readonly mood: number; readonly wait: number}
}

// Out of a cut that has just begun it is gone: from how near, how often, and how much more often with little life left.
export type Shies = {readonly chance: number; readonly range: number; readonly weak: number}

// The third quick cut in a row is answered: how often, and how hard it is to throw out of that.
export type Third = {readonly chance: number; readonly steel: number}

// How enemies meet a friend.
export const Manner = Schema.Literals(['still', 'guard', 'fight'])

export type Table = {
	// The horn of a lookout has sounded.
	readonly alert: (by: Fighter) => void
	readonly arena: (slot: number) => Option.Option<Arena>
	readonly chronicle: Chronicle
	readonly hunting: (foe: number, friend: number) => boolean
	// Whether somebody would come if this one blew his horn.
	readonly isHeard: (by: Fighter) => boolean
	readonly manner: typeof Manner.Type
	readonly minds: readonly Mind[]
}

// `Move` is every move it asks of its body. A kind whose body has not learnt one of them does not compile.
export abstract class Mind<Own extends Ways = Ways, Move extends string = string> {
	protected readonly dice: Dice
	readonly me: Fighter
	protected readonly table: Table
	protected readonly ways: Own
	readonly approach: Approach
	heard = 0
	openingIn = 0
	hops = 0
	hopped = -9
	readonly detour = new Detour()
	readonly order = new Order()
	// Where it stands while nobody is on its ground.
	readonly post = new Vec()

	// How far he is from here in this step, and which way.
	protected range = Infinity
	protected to = Infinity
	// Whether it is its turn to strike him: several on one do not all strike together, the next only when the first has gone
	// through. And whether it may, as each mind sees that.
	protected turn = false
	protected may = false

	mood: number
	t = 0
	wait: number
	side = 1
	heat = 0
	// Another blow follows the one before.
	again = false
	// Whether it has tried to call the others since it saw somebody: once, however that went.
	called = false
	// Somebody else had his turn, and until when it breathes after that.
	queues = false
	breathes = 0
	// The others who are after the same one in this step, and how many there were when it last ranked them.
	protected allies: readonly Mind[] = []
	crowd = 0
	// How well it knows a habit, how long it has seen him load, and whether it has just got out of something.
	habit = 0
	load = 0
	wary = false
	// The last move it saw, and what of it it has still to take in.
	seen = -1
	protected was: Motion = NOTHING
	protected answer: Motion = NOTHING
	answerIn = 0
	protected news: Motion = NOTHING

	constructor(me: Fighter, table: Table, dice: Dice, ways: Own) {
		this.me = me
		this.table = table
		this.dice = dice
		this.approach = new Approach(me, dice, table.chronicle, ways.pace)
		this.post.set(me.place)
		this.ways = ways
		this.mood = ways.starts.mood
		this.wait = ways.starts.wait
	}

	protected abstract engage(): void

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

	get spent() {
		if (!String.isEmpty(this.me.act.def.warn)) return this.me.act.t - this.me.act.def.bite[1]
		return this.me.act.def.open === 'thrown' ? this.me.act.t : Infinity
	}

	// Whether another has to wait for it. The first enemy steps in behind the spent swing of one of his own.
	busyFor(other: Mind) {
		if (this.ways.pairs && other.ways.pairs && this.spent < DELAY) return true
		if (String.isEmpty(this.me.act.def.warn)) return this.order.active
		return this.me.act.t < this.me.act.def.bite[1] + (this.me.act.runs ? 0 : 0.05)
	}

	protected get fights() {
		return this.table.manner === 'fight'
	}

	protected draw(by: Roll) {
		return by[0] + this.dice.roll() * by[1]
	}

	// He is dead, or lies there.
	protected get isDown() {
		return this.me.foe.dead || this.me.foe.act.def.lying
	}

	// One of its own kind is after him too.
	protected get kin() {
		return Array.some(this.allies, mind => mind.me.kind === this.me.kind)
	}

	// Whether it may go for him where he stands, so many metres up or down at most.
	protected mayStrike(level: number) {
		return this.turn && !this.isDown && Math.abs(this.me.foe.place.y - this.me.place.y) < level
	}

	// Several on one do not all strike together: the next only when the first has gone through, after a breath of its own
	// that nobody can count along with.
	private queue() {
		if (Array.some(this.allies, mind => mind.busyFor(this))) {
			this.queues = true
			return false
		}
		if (this.queues) this.breathes = this.me.time + BREATH * this.dice.roll() ** 2
		this.queues = false
		return this.me.time >= this.breathes
	}

	// One of its own kind has raised that blow a step ago, and nobody else is at it: now and then it strikes with him.
	protected joins(move: string) {
		const first = Array.filter(this.allies, mind => mind.busyFor(this))
		const other = first[0]
		if (first.length !== 1 || Predicate.isUndefined(other) || other.me.kind !== this.me.kind) {
			return Option.none<Order>()
		}
		const order: Order = other.order
		const since = this.table.chronicle.tick - order.start
		return Option.liftPredicate(order, one => one.active && one.move === move && since === 1 && this.dice.roll() < PAIR)
	}

	// How many of them are nearer: whoever is not the first waits further out, at a side of its own.
	protected rank() {
		this.crowd = this.allies.length
		return Array.countBy(this.allies, mind => mind.me.range < this.range)
	}

	// So fast towards him, and aside.
	protected heads(on: number, aside = 0) {
		this.me.local(this.me.want, aside, on, this.to)
	}

	// The same, round what stands in the way.
	protected walks(on: number, aside = 0) {
		this.heads(on, aside)
		this.detour.bend(this.me, DT)
	}

	// Round him, the slower the more it goes to him or away.
	protected rounds(on: number) {
		const ahead = clamp(on, -1, 1)
		this.heads(ahead, this.side * Math.sqrt(1 - ahead * ahead * 0.8))
	}

	// Round what stands in the way, and where that leads nowhere the other way round him.
	protected bends() {
		this.detour.bend(this.me, DT)
		if (this.detour.isStuck) this.side = -this.side
	}

	protected hop(dir: number) {
		this.hops = this.me.time - this.hopped < 2.5 ? Number.increment(this.hops) : 1
		if (this.hops > 2) {
			this.hops = 0
			return
		}
		this.hopped = this.me.time
		const far = this.me.kind.motions.hop.lunge.far
		for (const offset of [0, 0.8, -0.8, 1.6, -1.6, 2.4, -2.4, 3.2]) {
			const angle = this.me.yaw + (dir + offset)
			if (this.me.contact.room(this.me.place, exactSin(angle), exactCos(angle), far) > far - 0.3) {
				this.me.start('hop', {dir: dir + offset})
				return
			}
		}
	}

	protected hopBack(wide: number) {
		this.hop(Math.PI + (this.dice.roll() - 0.5) * wide)
	}

	protected hopAside(by: Roll) {
		this.hop(this.flip() * this.draw(by))
	}

	// It goes round him for a while before it thinks again.
	protected keepsOff(waits: Roll) {
		this.me.faceTo(this.to)
		this.set(MOOD.ring, this.draw(waits))
	}

	// Out of a cut that has just begun, the sooner the less life it has.
	protected leapsOff(how: Shies, wide: number, waits: Roll) {
		if (!this.shies(how)) return false
		this.hopBack(wide)
		this.keepsOff(waits)
		return true
	}

	// Seconds until he is here on a rope, or comes down here.
	private get flight() {
		const hero: Fighter = this.me.foe
		const near = hero.velocity.x * (this.me.place.x - hero.place.x) + hero.velocity.z * (this.me.place.z - hero.place.z)
		if (hero.alt <= 0.1 || this.range <= 1 || near <= 7.5 * this.range) return Infinity
		return Math.abs(hero.place.y + hero.alt - this.me.place.y) < 3 ? (this.range * this.range) / near : Infinity
	}

	private get fall() {
		const hero: Fighter = this.me.foe
		const gravity: number = hero.feel.fall.gravity
		const y = hero.place.y + hero.alt - this.me.place.y
		if (hero.alt <= 0 || y < 1.7 || hero.vy > 0) return Infinity
		return (hero.vy + Math.sqrt(hero.vy * hero.vy + 2 * gravity * larger(0, y))) / gravity
	}

	// He hears a falling blow or a body flying in on a rope before he can see it.
	private under() {
		const flight = this.flight
		const t = isFiniteNumber(flight) ? flight : this.fall
		if (this.me.foe.dead || !isFiniteNumber(t)) {
			this.heard = 0
			return false
		}
		return this.heard >= 0 && t <= 0.8 && this.answerFall(t, isFiniteNumber(flight) ? FLIES : FALLS)
	}

	private answerFall(t: number, how: typeof FALLS) {
		const hero: Fighter = this.me.foe
		const act: Fighter['act'] = this.me.act
		const x = hero.place.x + hero.velocity.x * t - this.me.place.x
		const z = hero.place.z + hero.velocity.z * t - this.me.place.z
		if (exactHypot(x, z) > 2.4 || this.me.alt > 0 || act.def.lying || act.kneels || act.name === 'hurt') return false
		if (this.heard === 0) this.heard = (0.2 + this.dice.roll() * 0.2) * how.later
		this.heard -= DT
		if (this.heard > 0) return false
		this.heard = -1
		const chance = this.dice.roll() + how.stays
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

	// He loads, or recovers from a blow.
	private get isOpen() {
		const act: Fighter['act'] = this.me.foe.act
		if (act.winds && act.held > 0.15) return true
		// Out of a first cut he is too soon.
		return (act.def.heavy || act.def.chain > 1) && act.t > act.def.bite[1] && act.t < act.def.free
	}

	protected seizes(uses = 0.9) {
		if (!this.fights || this.crowd === 0 || this.me.foe.dead || !this.isOpen) {
			this.openingIn = 0
			return false
		}
		if (this.openingIn === 0) this.openingIn = this.dice.roll() < uses ? 0.08 + this.dice.roll() * 0.2 : -1
		if (this.openingIn > 0) this.openingIn = larger(1e-6, this.openingIn - DT)
		if (!Number.between(this.openingIn, {maximum: 1e-5, minimum: 0}) || !this.isBeside) return false
		this.openingIn = -1
		return true
	}

	private get isBeside() {
		return this.turn && this.me.alt <= 0 && this.range <= 5.5 && this.me.clear()
	}

	protected start(move: Move) {
		return this.me.start(move)
	}

	protected strike(move: Move) {
		this.me.strike(move)
	}

	// What it has just begun is told at once, and its impatience is spent.
	protected commit() {
		this.heat = 0
		this.order.set(this.me.act.name, this.me.foe.slot, this.table.chronicle.tick, this.me.act.rate)
		this.table.chronicle.say('plan', this.me).rate = this.me.act.rate
		this.me.evaded.clear()
	}

	private cancel() {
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

	private reconsider() {
		if (!this.order.active) return
		if (this.target >= 0 && this.fights && !this.me.dead && !this.me.hook.towed) return
		if (!this.me.dead && this.me.act.name === this.order.move && this.me.act.t < this.bitesAt()) this.me.stop()
		this.cancel()
	}

	decide(errand = Option.none<Errand>()) {
		this.reconsider()
		this.me.guarding = this.table.manner === 'guard' && !this.me.dead
		if (this.me.guarding && this.me.foe.slot >= 0) this.me.faceTo(this.me.toward)
		this.me.want.put(0, 0, 0)
		if (this.me.dead || !this.fights) return
		if (this.me.foe.slot < 0) {
			this.called = false
			this.goHome(Option.getOrElse(errand, () => ({pace: STROLL, x: this.post.x, z: this.post.z})))
			return
		}
		this.range = this.me.range
		this.to = this.me.toward
		this.allies = Array.filter(this.table.minds, mind => mind !== this && !mind.me.dead && mind.me.foe === this.me.foe)
		this.turn = this.queue()
		this.think()
	}

	// With nobody to fight it walks back to its post, and is whole again before long.
	private goHome(to: Errand) {
		if (!this.me.rehearsing) this.me.hp = smaller(this.me.full, this.me.hp + this.me.full * 0.25 * DT)
		const x = to.x - this.me.place.x
		const z = to.z - this.me.place.z
		const far = exactHypot(x, z)
		if (far < 0.6 || this.me.act.on || this.me.alt > 0) return
		// Unhurried behind a mark that moves on, so that he never stops and starts.
		const speed = smaller(to.pace, far * 1.6)
		this.me.want.put((x / far) * speed, 0, (z / far) * speed)
		this.detour.bend(this.me, DT)
		this.me.faceTo(exactAtan2(this.me.want.x, this.me.want.z))
	}

	// After the step: is its blow over, or was it thrown out of it?
	settle() {
		const gone = this.table.chronicle.tick - this.order.start
		if (!this.order.active || this.me.act.name === this.order.move) return
		if (gone < this.bitesAt() * HZ) this.cancel()
		else this.order.active = false
	}

	protected think() {
		this.habit *= exactExp(-DT / 7)
		this.t += DT
		if (this.signals()) return
		if (
			!this.approach.watch(
				() => Array.map(this.allies, mind => mind.approach),
				() => this.under()
			)
		) {
			this.engage()
		} else if (this.approach.can && this.approach.following) {
			this.goesRound()
		}
	}

	// Of one who watches alone: arm up, and then the horn. A blow that throws him out of it keeps the others where they are.
	private signals() {
		const act: Fighter['act'] = this.me.act
		if (act.name === 'horn') {
			this.me.faceTo(this.to)
			if (act.t >= act.def.touch && !act.told) {
				act.told = true
				this.table.chronicle.say('horn', this.me, {at: this.me.rig.head.at})
				this.table.alert(this.me)
			}
			return true
		}
		if (this.called || act.on || this.me.alt > 0 || !Number.between(this.range, SIGNALS)) return false
		this.called = true
		if (Predicate.isUndefined(this.me.kind.motions['horn']) || !this.table.isHeard(this.me)) return false
		this.me.start('horn')
		return true
	}

	// What the other just began is noticed a little later, never at once.
	protected notice() {
		const act: Fighter['act'] = this.me.foe.act
		const began = act.on && this.me.foe.mark !== this.seen
		this.seen = this.me.foe.mark
		if (began) {
			this.answer = act.def
			this.answerIn = 0.15 + this.dice.roll() * 0.15
			if (act.def.dash && this.was.cuts) this.habit += 1
			this.was = act.def
		}
		this.news = NOTHING
		if (this.answer === NOTHING) return
		this.answerIn -= DT
		if (this.answerIn >= 0) return
		this.news = this.answer
		this.answer = NOTHING
	}

	// Once it has had enough, and then harder to throw out of what it answers with.
	protected snaps(steel: number) {
		if (!this.me.bore && !this.me.enough) return false
		this.hardens(steel)
		return true
	}

	// From here on it is harder to throw out of what it does.
	protected hardens(steel: number) {
		this.me.bore = false
		this.me.enough = false
		this.me.steel = larger(this.me.steel, steel)
	}

	protected shies(how: Shies) {
		return this.news.cuts && this.range < how.range && this.dice.roll() < how.chance + (this.me.hp < 40 ? how.weak : 0)
	}

	// He loads a blow and it sees that, sooner or later: once for each.
	protected seesLoading(after: Roll) {
		const blow: Fighter['act'] = this.me.foe.act
		if (!blow.winds || this.load > 0 || blow.held <= this.draw(after)) return false
		this.load = 1
		return true
	}

	// He lets go of it: once for each.
	protected seesRelease() {
		const blow: Fighter['act'] = this.me.foe.act
		if (!blow.def.heavy) this.load = 0
		if (!blow.def.heavy || !blow.let || this.load > 1 || blow.struck) return false
		this.load = 2
		return true
	}

	// Whether another blow was to follow: once.
	protected takesUp() {
		const was: boolean = this.again
		this.again = false
		return was
	}

	protected flip() {
		return this.dice.roll() < 0.5 ? 1 : -1
	}

	keep(tape: Tape) {
		tape.keep(this, 'detour', 'approach', 'heard', 'openingIn', 'hops', 'hopped', 'called')
		this.order.keep(tape, this.me)
		tape.keep(this, 'post', 'mood')
		const motions = this.me.foe.kind.motions
		this.was = motions[this.me.word(tape, this.was.name)] ?? NOTHING
		this.answer = motions[this.me.word(tape, this.answer.name)] ?? NOTHING
		tape.keep(
			this,
			'answerIn',
			'crowd',
			'habit',
			'heat',
			'load',
			'seen',
			'side',
			't',
			'wait',
			'again',
			'queues',
			'breathes',
			'wary'
		)
	}
}
