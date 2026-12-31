// The whole fight: every friend, every enemy, and one step of all of them.
import {Array, Filter, Function, Number, Option, Predicate, Struct, pipe} from 'effect'

import type {ActorView} from './actor.ts'
import {walkerAt} from './beat.ts'
import type {Blade} from './blade.ts'
import {Blow} from './blow.ts'
import {Chronicle} from './events.ts'
import {exactHypot, exactSin} from './exact.ts'
import {Fighter} from './fighter.ts'
import {Gate} from './gate.ts'
import {ENEMY_KINDS, HERO_KIND, enemyAt, moveOf} from './kinds.ts'
import type {Kind} from './kinds.ts'
import {encounterAt} from './land.ts'
import type {Land, SpawnPoint} from './land.ts'
import {forRange, isFiniteNumber, larger, u32} from './math.ts'
import {Dice} from './mind.ts'
import type {Manner, Mind} from './mind.ts'
import {Pair, footing, meets} from './pair.ts'
import {Pilot} from './pilot.ts'
import {Slab} from './slab.ts'
import {Swing} from './swing.ts'
import {Tape} from './tape.ts'
import type {Vec} from './vector.ts'
import {ACTORS, ENEMIES, FRIENDS, HZ} from './wire.ts'
import type {ActorInput} from './wire.ts'

// Metres within which a friend counts for how much life an enemy has.
const COUNTS = 20
// Metres within which somebody is worth a look, and how much nearer another has to be to be looked at instead.
const SIGHT = 32
const ORIGIN: SpawnPoint = {x: 0, y: 0, yaw: 0, z: 0}
export const FIRST_POST: Post = {ground: 0, kind: 0, nth: 0}
const TARGETS = 1 + ACTORS * 4 + ENEMIES
const SEATS = TARGETS + ACTORS
const MS = 1000 / HZ
const ROUNDS = Array.range(0, 15)
// What an enemy is, by its place among the kinds, which of the land's grounds it keeps, and its place in that company.
export type Post = {readonly ground: number; readonly kind: number; readonly nth: number}

function kindOf(slot: number, kind: number) {
	return slot < FRIENDS ? HERO_KIND : enemyAt(kind)
}

// One place in the lobby and whoever stands there.
class Seat {
	readonly fighter: Fighter
	readonly mind: Option.Option<Mind>
	readonly pilot: Option.Option<Pilot>
	readonly swing: Gate | Swing

	constructor(options: {
		readonly fighter: Fighter
		readonly mind: Option.Option<Mind>
		readonly pilot: Option.Option<Pilot>
		readonly swing: Gate | Swing
	}) {
		this.fighter = options.fighter
		this.mind = options.mind
		this.pilot = options.pilot
		this.swing = options.swing
	}

	keep(tape: Tape) {
		this.fighter.keep(tape)
		Option.map(this.mind, mind => {
			mind.keep(tape)
		})
		Option.map(this.pilot, pilot => {
			pilot.keep(tape)
		})
	}
}

function floorDistance(a: Fighter, b: Fighter) {
	return (a.place.x - b.place.x) ** 2 + (a.place.z - b.place.z) ** 2
}

function holds(me: Fighter) {
	const hauled: Option.Option<Fighter> = me.hook.hauled
	if (Option.exists(hauled, one => one.kind.foe)) return hauled
	if (me.foe.slot >= FRIENDS && !me.foe.dead && me.act.def.power > 0) return Option.some(me.foe)
	return Option.none<Fighter>()
}

export class Many {
	notice = 0
	readonly on = new Uint8Array(ACTORS)
	// How many have been in each place, so that another one there is news.
	readonly born = new Uint32Array(ACTORS)
	// Which of the kinds stands in each enemy's place.
	readonly kinds = new Uint32Array(ACTORS)
	// Which of the land's grounds it keeps.
	readonly grounds = new Float64Array(ACTORS)
	// The how manieth of those who keep it.
	readonly ranks = new Uint32Array(ACTORS)
	readonly size: number

	readonly chronicle = new Chronicle()
	minds: readonly Mind[] = []
	// Only Dev mode holds them back.
	manner: typeof Manner.Type = 'fight'
	private readonly blank: Float64Array
	private readonly blow: Blow
	private readonly dice: readonly Dice[]
	private foes: readonly Fighter[] = []
	private friends: readonly Fighter[] = []
	private readonly land: Land
	// Whom somebody fights who fights nobody.
	private readonly nobody: Fighter
	// The two and two near enough to touch in this step, first in a list that only ever grows.
	private near = 0
	private readonly pairs: Pair[] = []
	private present: readonly Seat[] = []
	private readonly seats: Option.Option<Seat>[]
	private readonly seed: number
	// How much room the state of one of them takes.
	private readonly stride: number

	constructor(options: {readonly land: Land; readonly seed: number}) {
		this.land = options.land
		this.seed = options.seed
		this.seats = Array.makeBy(ACTORS, () => Option.none())
		this.dice = Array.makeBy(
			ENEMIES,
			nth => new Dice(Number.increment(Math.floor(options.seed * 7919) + (FRIENDS + nth) * 104_729))
		)
		this.nobody = this.fighterAt(-1, ORIGIN, HERO_KIND)
		this.nobody.place.x = 1e6
		this.nobody.dead = true
		this.blow = new Blow(this.chronicle, this.nobody)
		const measure = new Tape(new Float64Array(0), {loads: false})
		const lengths = Array.map([HERO_KIND, ...ENEMY_KINDS], kind => {
			const seat = this.seatAt(kind.foe ? FRIENDS : 0, ORIGIN, kind)
			measure.seek(0)
			seat.keep(measure)
			const page = new Float64Array(measure.length)
			seat.keep(new Tape(page, {loads: false}))
			// A number that starts at 0 is laid out as a whole one. Its first fraction, maybe in the middle of a fight, would lay
			// out the whole class anew and cost every function compiled for it: here each has had one before anybody fights.
			seat.keep(new Tape(Float64Array.from(page, Function.constant(0.5)), {loads: true}))
			seat.keep(new Tape(page, {loads: true}))
			return page.length
		})
		this.stride = Array.reduce(lengths, 0, larger)
		this.size = SEATS + ACTORS * this.stride
		this.blank = new Float64Array(this.size)
	}

	get events() {
		return this.chronicle.ring
	}

	get tick() {
		return this.chronicle.tick
	}

	fighter(slot: number) {
		return Option.map(Option.flatten(Array.get(this.seats, slot)), seat => seat.fighter)
	}

	fighting(slot: number) {
		return this.on[slot] === 1 && Option.exists(this.fighter(slot), fighter => !fighter.dead)
	}

	// Beyond its reach an enemy lets go of him, so that it never follows to where friends arrive.
	hunting(foe: number, friend: number) {
		return this.fighting(friend) && Option.exists(this.fighter(friend), one => this.isWithin(foe, one))
	}

	ground(slot: number) {
		return encounterAt(this.land, this.grounds[slot] ?? -1)
	}
	// Where somebody is to be at this moment while nobody disturbs him, from where he was put. None if he stands still.
	private errand(slot: number, home: Vec) {
		const ground = this.ground(slot)
		if (Predicate.isUndefined(ground)) return Option.none<{readonly x: number; readonly z: number}>()
		const nth = u32(this.ranks, slot)
		const seconds = this.tick / HZ
		if (Array.isReadonlyArrayNonEmpty(ground.beat)) return walkerAt(ground.beat, nth, seconds)
		return Option.map(ground.site, site => ({
			x: home.x,
			z: home.z + 3.2 * exactSin(seconds * 0.52 + ((site.seed + nth * 0.17) % 1) * 6.28)
		}))
	}
	// Whoever walks a beat, and has seen nobody yet.
	private strolls(slot: number) {
		const ground = this.ground(slot)
		return (
			Predicate.isNotUndefined(ground) && (Option.isSome(ground.site) || Array.isReadonlyArrayNonEmpty(ground.beat))
		)
	}
	private isWithin(foe: number, friend: Fighter) {
		const ground = this.ground(foe)
		// Sentries walk their beat before noticing somebody. Once engaged
		// they keep the same leash and fighting rules as the other enemies.
		if (this.strolls(foe)) {
			const guard = Option.getOrUndefined(this.fighter(foe))
			if (
				Predicate.isNotUndefined(guard) &&
				guard.foe.slot < 0 &&
				guard.hp === guard.full &&
				floorDistance(guard, friend) > 14 * 14
			) {
				return false
			}
		}
		return (
			Predicate.isUndefined(ground) ||
			exactHypot(friend.place.x - ground.at.x, friend.place.z - ground.at.z) <
				ground.radius + enemyAt(u32(this.kinds, foe)).leash
		)
	}

	// Whom somebody has in mind, -1 for nobody.
	target(slot: number) {
		return Option.match(this.fighter(slot), {onNone: Function.constant(-1), onSome: fighter => fighter.foe.slot})
	}

	private there(slot: number) {
		return Option.filter(this.fighter(slot), () => this.on[slot] === 1)
	}

	private enemy(slot: number) {
		return Option.filter(this.there(slot), fighter => fighter.kind.foe)
	}

	private fighterAt(slot: number, at: SpawnPoint, kind: Kind) {
		const seed = slot < FRIENDS ? this.seed * 0.37 + 0.1 + slot * 3.1 : this.seed * 0.53 + 0.6 + (slot - FRIENDS) * 3.1
		return new Fighter(
			{chronicle: this.chronicle, kind, land: this.land, other: one => this.there(one), slot},
			{...at, seed}
		)
	}

	private swingOf(fighter: Fighter) {
		const weapon: Blade = fighter.blade
		return weapon instanceof Slab
			? new Gate(fighter, weapon, this.chronicle, this.blow)
			: new Swing(fighter, this.chronicle, this.blow)
	}

	private seatAt(slot: number, at: SpawnPoint, kind: Kind) {
		const fighter = this.fighterAt(slot, at, kind)
		fighter.foe = this.nobody
		fighter.sight = this.nobody.rig.head.at
		return new Seat({
			fighter,
			mind: kind.foe
				? Option.some(kind.mind(fighter, this, this.dice[slot - FRIENDS] ?? new Dice(slot)))
				: Option.none(),
			pilot: kind.foe ? Option.none() : Option.some(new Pilot(fighter, () => this.foes)),
			swing: this.swingOf(fighter)
		})
	}

	// Who is there, after somebody came or went.
	private gather() {
		this.present = pipe(
			this.seats,
			Array.map((seat, slot) => Option.filter(seat, () => this.on[slot] === 1)),
			Array.getSomes
		)
		const [foes, friends] = pipe(
			this.present,
			Array.map(Struct.get('fighter')),
			Array.partition(Filter.fromPredicate((fighter: Fighter) => fighter.kind.foe))
		)
		this.foes = foes
		this.friends = friends
		this.minds = pipe(this.present, Array.map(Struct.get('mind')), Array.getSomes)
	}

	// The lower slot first: a friend before an enemy.
	private pairUp() {
		this.near = 0
		forRange(0, this.present.length, nth => {
			const seat = this.present[nth]
			if (Predicate.isUndefined(seat)) return
			forRange(Number.increment(nth), this.present.length, other => {
				const second = this.present[other]
				if (Predicate.isNotUndefined(second)) this.pair(seat.fighter, second.fighter)
			})
		})
	}

	private pair(p: Fighter, q: Fighter) {
		if (!meets(p, q)) return
		const pair = this.pairs[this.near] ?? new Pair(p, q)
		pair.join(p, q)
		this.pairs[this.near] = pair
		this.near += 1
	}

	join(slot: number, at: SpawnPoint, post: Post = FIRST_POST) {
		if (this.on[slot] === 1) return
		this.kinds[slot] = post.kind
		this.grounds[slot] = post.ground
		this.ranks[slot] = post.nth
		this.spawn(slot, at)
	}

	private spawn(slot: number, at: SpawnPoint) {
		if (this.on[slot] === 1) this.forget(slot)
		// A raised body can be seen before the next tick. Its bones must already be here.
		const seat = this.seatAt(slot, at, kindOf(slot, u32(this.kinds, slot)))
		seat.fighter.pose(1 / HZ)
		this.seats[slot] = Option.some(seat)
		this.on[slot] = 1
		this.born[slot] = Number.increment(u32(this.born, slot))
		// A new body, even a metre from the old one, is a cut for both the lens and the painted pose.
		// Use the shared tick, not this replica’s local birth counter. Water rescues have positive times.
		seat.fighter.ground.returned = -Number.increment(this.tick)
		this.gather()
		return seat.fighter
	}

	// A new pose and pilot, not a heal, resurrection or fresh immunity.
	relocate(slot: number, at: SpawnPoint) {
		Option.map(this.fighter(slot), previous => {
			const next = this.spawn(slot, at)
			next.hp = previous.hp
			next.immune = previous.immune
			next.keepAlive(previous.least)
			next.posture = previous.posture
			next.pause = previous.pause
			next.dead = previous.dead
			if (next.dead) next.start('fall', {t: 0.72})
		})
	}

	resume(slot: number) {
		this.on[slot] = 1
		this.gather()
	}

	leave(slot: number) {
		this.on[slot] = 0
		this.gather()
		this.forget(slot)
	}

	private forget(slot: number) {
		for (const mind of this.minds) mind.forget(slot)
		// A friend who reconnects must not keep aiming at a fighter replaced while away.
		for (const seat of Array.getSomes(this.seats)) {
			seat.fighter.leaves(slot, this.nobody)
			Option.map(seat.pilot, pilot => {
				pilot.input.leaves(slot)
			})
		}
	}

	private pilot(slot: number) {
		return pipe(this.seats, Array.get(slot), Option.flatten, Option.flatMap(Struct.get('pilot')))
	}

	hear(slot: number, input: ActorInput) {
		Option.map(this.pilot(slot), pilot => {
			pilot.input.copy(input)
		})
	}

	// What a friend was last heard to ask.
	heard(slot: number, out: ActorInput) {
		Option.map(this.pilot(slot), pilot => {
			out.copy(pilot.input)
			out.done()
		})
	}

	// The one he is locked on or in the middle of a blow at or on the rope to, else the nearest.
	private select(seat: Seat) {
		if (seat.fighter.kind.foe) {
			// Whom a drawn hand has it does not leave for another.
			const target = seat.fighter.drawn.holds
				? this.fighter(seat.fighter.drawn.whom)
				: Option.flatMap(seat.mind, mind => this.fighter(mind.target))
			if (Option.isSome(target)) return target
		} else {
			const held = holds(seat.fighter)
			if (Option.isSome(held)) return held
			const locked = Option.match(seat.pilot, {onNone: Function.constant(-1), onSome: pilot => pilot.input.lock})
			const foe = Option.filter(
				this.enemy(locked),
				other => !other.dead && floorDistance(seat.fighter, other) <= SIGHT * SIGHT
			)
			if (Option.isSome(foe)) return foe
		}
		return this.nearest(seat.fighter)
	}

	private nearest(me: Fighter) {
		return Array.reduce(
			me.kind.foe ? Array.filter(this.friends, friend => this.isWithin(me.slot, friend)) : this.foes,
			{far: SIGHT, other: Option.none<Fighter>()},
			(best, other) => {
				if (other.dead) return best
				const straight = Math.sqrt(floorDistance(me, other) + (me.place.y - other.place.y) ** 2)
				const kept = other === me.foe ? 0.6 : 0
				return straight - kept < best.far ? {far: straight - kept, other: Option.some(other)} : best
			}
		).other
	}

	private think(mind: Mind, me: Fighter) {
		if (!me.dead) {
			const near = Array.countBy(this.friends, friend => !friend.dead && floorDistance(me, friend) <= COUNTS * COUNTS)
			me.share(Number.max(1, near))
		}
		mind.decide(this.errand(me.slot, mind.post))
	}

	// Reset the whole seat, including its joints and pilot. Never solve a pair
	// against a broken pose or carry it into somebody else's saved state.
	private replace(fighter: Fighter) {
		const spot = fighter.ground.home()
		this.leave(fighter.slot)
		this.spawn(fighter.slot, spot)
	}

	// On disk each seat has its own fixed slice. One bad slice does not cost the others their game.
	recover(page: Float64Array) {
		for (const seat of this.present) {
			const from = SEATS + seat.fighter.slot * this.stride
			for (const word of page.subarray(from, from + this.stride)) {
				if (!isFiniteNumber(word)) {
					this.replace(seat.fighter)
					break
				}
			}
		}
	}

	step() {
		this.chronicle.pass()
		for (const seat of this.present) {
			if (!seat.fighter.sound) this.replace(seat.fighter)
		}
		Option.map(Option.all([this.land.country, Array.get(this.present, this.tick % this.present.length)]), pair => {
			const at: Vec = pair[1].fighter.place
			pair[0].scout(at.x, at.z)
		})
		this.pairUp()
		const now = this.tick * MS
		for (const seat of this.present) {
			seat.fighter.contact.survey()
			seat.fighter.turnTo(Option.getOrElse(this.select(seat), Function.constant(this.nobody)), this.nobody)
			Option.map(seat.pilot, pilot => {
				pilot.listen(now)
			})
		}
		for (const seat of this.present) {
			Option.map(seat.mind, mind => {
				this.think(mind, seat.fighter)
			})
		}
		for (const seat of this.present) {
			Option.map(seat.pilot, pilot => {
				pilot.step(now)
			})
		}
		this.move()
		for (const seat of this.present) {
			seat.fighter.settle()
			Option.map(seat.pilot, pilot => {
				pilot.settle(now)
			})
			Option.map(seat.mind, mind => {
				mind.settle()
			})
		}
	}

	// All bodies one step on, out of each other and of the walls, and then what their edges meet.
	private move() {
		this.chronicle.run()
		const clock = this.tick / HZ
		for (const seat of this.present) seat.fighter.advance(1 / HZ, clock)
		for (const seat of this.present) seat.fighter.free()
		this.separate(Array.take(this.pairs, this.near))
		this.strike()
		this.end()
	}

	private separate(near: readonly Pair[]) {
		for (const pair of near) if (!pair.rivals) pair.give()
		for (const seat of this.present) footing(seat.fighter)
		for (const pair of near) if (pair.rivals) pair.give()
		for (const seat of this.present) if (seat.fighter.rig.build.weapon.claw) seat.fighter.drawn.clutch()
		for (const nth of ROUNDS) if (!this.solve(near, nth)) break
	}

	private strike() {
		for (const seat of this.present) seat.swing.step(seat.fighter.kind.foe ? this.friends : this.foes)
	}

	private end() {
		for (const seat of this.present) {
			if (Array.isReadonlyArrayNonEmpty(seat.fighter.contact.close)) seat.fighter.blade.free()
		}
		for (const seat of this.present) seat.fighter.warn()
		for (const seat of this.present) seat.fighter.comeDown()
		for (const seat of this.present) seat.fighter.remember()
	}

	private solve(near: readonly Pair[], nth: number) {
		const moved = {any: false}
		for (const seat of this.present) if (seat.fighter.clean(nth)) moved.any = true
		for (const pair of near) if (pair.solve(nth)) moved.any = true
		return moved.any
	}

	raise(slot: number, hp: number, at: Option.Option<SpawnPoint>, immune: number) {
		Option.map(at, spot => {
			this.spawn(slot, spot)
		})
		Option.map(Option.flatten(Array.get(this.seats, slot)), seat => {
			seat.fighter.raise(hp, immune, {rises: Option.isNone(at)})
			Option.map(seat.pilot, pilot => {
				pilot.forget()
			})
		})
	}

	view(slot: number, out: ActorView) {
		out.hide()
		if (this.on[slot] !== 1) return
		Option.map(this.fighter(slot), fighter => {
			out.copy(fighter.view(moveOf))
		})
	}

	// Each in his own place on the page, so a phone that lacks somebody has the others where the server has them.
	private keep(page: Float64Array, options: {readonly loads: boolean}, sleeping: readonly number[] = []) {
		const tape = new Tape(page, options)
		this.chronicle.keep(tape)
		const changed = {on: false}
		forRange(0, ACTORS, slot => {
			const prev = this.on[slot] ?? 0
			const next = tape.num(prev)
			this.on[slot] = next
			if (options.loads && next !== prev) changed.on = true
		})
		forRange(0, ACTORS, slot => {
			this.kinds[slot] = tape.num(this.kinds[slot] ?? 0)
		})
		forRange(0, ACTORS, slot => {
			this.grounds[slot] = tape.num(this.grounds[slot] ?? 0)
		})
		forRange(0, ACTORS, slot => {
			this.ranks[slot] = tape.num(this.ranks[slot] ?? 0)
		})
		// Keep each enemy's stream, even between a departure and the next arrival.
		for (const dice of this.dice) dice.keep(tape)
		if (options.loads) this.occupy({regather: changed.on})
		// Offline seats are saved only in the server archive, never on a phone.
		const kept = Array.flatMap(sleeping, slot => {
			tape.seek(Number.increment(slot))
			tape.num(1)
			return Option.toArray(this.seats[slot] ?? Option.none())
		})
		const targets = pipe(
			this.present,
			Array.appendAll(kept),
			Array.map(seat => {
				tape.seek(TARGETS + seat.fighter.slot)
				const target = tape.num(seat.fighter.foe.slot)
				tape.seek(SEATS + seat.fighter.slot * this.stride)
				seat.keep(tape)
				return target
			})
		)
		if (options.loads) {
			for (const pair of Array.zip(this.present, targets)) {
				const foe = this.there(pair[1])
				pair[0].fighter.turnTo(Option.getOrElse(foe, Function.constant(this.nobody)), this.nobody)
			}
		}
	}

	// Somebody in every place that is taken, before he is told who he is.
	private occupy(options: {readonly regather: boolean}) {
		const added = {any: false}
		forRange(0, ACTORS, slot => {
			if (this.on[slot] !== 1) return
			const kind = kindOf(slot, u32(this.kinds, slot))
			if (Option.exists(this.fighter(slot), fighter => fighter.kind === kind)) return
			this.seats[slot] = Option.some(this.seatAt(slot, ORIGIN, kind))
			added.any = true
		})
		if (options.regather || added.any) this.gather()
	}

	save(page: Float64Array, sleeping: readonly number[] = []) {
		page.set(this.blank)
		this.keep(page, {loads: false}, sleeping)
	}

	load(page: Float64Array) {
		this.keep(page, {loads: true})
	}
}
