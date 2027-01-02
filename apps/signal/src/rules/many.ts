// The whole fight: every friend, every enemy, and one step of all of them.
import {Array, Filter, Function, Number, Option, Predicate, Struct, pipe} from 'effect'

import type {ActorView} from './actor.ts'
import {ALARMED, Alarms, HEARD} from './alarm.ts'
import {walkerAt} from './beat.ts'
import type {Blade} from './blade.ts'
import {Blow} from './blow.ts'
import type {Encounter} from './encounter.ts'
import {Chronicle} from './events.ts'
import {exactCos, exactHypot, exactSin} from './exact.ts'
import {Fighter} from './fighter.ts'
import {Gate} from './gate.ts'
import {ENEMY_KINDS, HERO_KIND, enemyAt, moveOf} from './kinds.ts'
import type {Kind} from './kinds.ts'
import {encounterAt} from './land.ts'
import type {Land, SpawnPoint} from './land.ts'
import {f64, forRange, isFiniteNumber, larger, u32} from './math.ts'
import {Dice, Mind, STROLL} from './mind.ts'
import type {Errand, Manner} from './mind.ts'
import {Pair, footing, meets} from './pair.ts'
import {Pilot} from './pilot.ts'
import {Slab} from './slab.ts'
import {Swing} from './swing.ts'
import {Tape} from './tape.ts'
import type {Vec} from './vector.ts'
import {ACTORS, DT, ENEMIES, FRIENDS, HZ, MS} from './wire.ts'
import type {ActorInput} from './wire.ts'

// Metres within which a friend counts for how much life an enemy has.
const COUNTS = 20
// Metres within which somebody is worth a look, and how much nearer another has to be to be looked at instead.
const SIGHT = 32
const ORIGIN: SpawnPoint = {x: 0, y: 0, yaw: 0, z: 0}
export const FIRST_POST: Post = {ground: 0, kind: 0, nth: 0}
// Metres a second of those who answer a horn.
const RUNS = 5.5
// Where on the page it stands who is there, whom each one is after, and each one's own slice.
const PRESENT = 1 + ALARMED
const TARGETS = PRESENT + ACTORS * 4 + ENEMIES
const SEATS = TARGETS + ACTORS
const ROUNDS = Array.range(0, 15)
// What an enemy is, by its place among the kinds, which of the land's grounds it keeps, and its place in that company.
export type Post = {readonly ground: number; readonly kind: number; readonly nth: number}

function kindOf(slot: number, kind: number) {
	return slot < FRIENDS ? HERO_KIND : enemyAt(kind)
}

// One place in the lobby and whoever stands there: a friend with his thumbs, an enemy with its mind.
class Seat {
	readonly brain: Mind | Pilot
	readonly fighter: Fighter
	readonly swing: Gate | Swing

	constructor(fighter: Fighter, brain: Mind | Pilot, swing: Gate | Swing) {
		this.brain = brain
		this.fighter = fighter
		this.swing = swing
	}

	keep(tape: Tape) {
		tape.keep(this, 'fighter', 'brain')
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
	readonly on = new Float64Array(ACTORS)
	// How many have been in each place, so that another one there is news.
	readonly born = new Uint32Array(ACTORS)
	// Which of the kinds stands in each enemy's place.
	readonly kinds = new Float64Array(ACTORS)
	// Which of the land's grounds it keeps.
	readonly grounds = new Float64Array(ACTORS)
	// The how manieth of those who keep it.
	readonly ranks = new Float64Array(ACTORS)
	readonly size: number

	readonly alarms = new Alarms()
	readonly chronicle = new Chronicle()
	minds: readonly Mind[] = []
	// Only Dev mode holds them back.
	manner: typeof Manner.Type = 'fight'
	private readonly blank: Float64Array
	private readonly blow: Blow
	private readonly dice: readonly Dice[]
	private foes: readonly Fighter[] = []
	private friends: readonly Fighter[] = []
	private pilots: readonly Pilot[] = []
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
			seat.keep(new Tape(Float64Array.from(page, Function.constant(0.5)), {loads: true, warming: true}))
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

	arena(slot: number) {
		return this.ground(slot)?.arena ?? Option.none()
	}

	// None of an empty place: to ask for that of nobody would survey land at the end of the world.
	ground(slot: number) {
		return this.on[slot] === 1 ? encounterAt(this.land, this.grounds[slot] ?? -1) : undefined
	}
	// Where somebody is to be at this moment while nobody disturbs him, from where he was put. None if he stands still.
	private errand(slot: number, home: Vec) {
		const ground = this.ground(slot)
		if (Predicate.isUndefined(ground)) return Option.none<Errand>()
		const nth = f64(this.ranks, slot)
		const seconds = this.tick / HZ
		if (Array.isReadonlyArrayNonEmpty(ground.beat)) {
			return pipe(
				this.alarm(ground),
				// Each to a side of his own.
				Option.map(at => ({pace: RUNS, x: at.x + 2 * exactSin(nth * 2.1), z: at.z + 2 * exactCos(nth * 2.1)})),
				Option.orElse(() => Option.map(walkerAt(ground.beat, nth, seconds), at => ({pace: STROLL, x: at.x, z: at.z})))
			)
		}
		return Option.map(ground.site, site => ({
			pace: STROLL,
			x: home.x,
			z: home.z + 3.2 * exactSin(seconds * 0.52 + ((site.seed + nth * 0.17) % 1) * 6.28)
		}))
	}
	// What calls those away who walk a road.
	private alarm(ground: Encounter) {
		return Array.isReadonlyArrayNonEmpty(ground.beat) ? this.alarms.near(ground.at, this.tick) : Option.none()
	}
	isRoused(slot: number) {
		return Option.exists(Option.fromUndefinedOr(this.ground(slot)), ground => Option.isSome(this.alarm(ground)))
	}
	alert(by: Fighter) {
		this.alarms.sound(by.place, this.tick)
	}
	// Only one who watches alone calls, and only where a patrol hears it.
	isHeard(by: Fighter) {
		const ground = this.ground(by.slot)
		return (
			Predicate.isNotUndefined(ground) &&
			ground.population.length === 1 &&
			Option.isNone(ground.site) &&
			Option.exists(this.land.country, country => Array.isReadonlyArrayNonEmpty(country.patrols(by.place, HEARD)))
		)
	}
	// Whoever walks a beat, and has seen nobody yet.
	private strolls(slot: number) {
		const ground = this.ground(slot)
		return (
			Predicate.isNotUndefined(ground) && (Option.isSome(ground.site) || Array.isReadonlyArrayNonEmpty(ground.beat))
		)
	}
	private isUnaware(foe: number, friend: Fighter, sight: number) {
		return Option.exists(
			this.fighter(foe),
			guard => guard.foe.slot < 0 && guard.hp === guard.full && floorDistance(guard, friend) > sight * sight
		)
	}
	private isWithin(foe: number, friend: Fighter) {
		const ground = this.ground(foe)
		if (Predicate.isUndefined(ground)) return true
		const leash = ground.radius + enemyAt(f64(this.kinds, foe)).leash
		const alarm = this.alarm(ground)
		// Whoever walks sees somebody only from near by, unless he has been called to look for him. Once engaged he keeps the
		// same leash and fighting rules as the other enemies.
		if (this.strolls(foe) && this.isUnaware(foe, friend, Option.isSome(alarm) ? 24 : 14)) return false
		if (Option.exists(alarm, at => exactHypot(friend.place.x - at.x, friend.place.z - at.z) < leash)) return true
		return exactHypot(friend.place.x - ground.at.x, friend.place.z - ground.at.z) < leash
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
		const brain = kind.foe
			? kind.mind(fighter, this, this.dice[slot - FRIENDS] ?? new Dice(slot))
			: new Pilot(fighter, () => this.foes)
		return new Seat(fighter, brain, this.swingOf(fighter))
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
		const brains = Array.map(this.present, seat => seat.brain)
		this.minds = Array.filter(brains, brain => brain instanceof Mind)
		this.pilots = Array.filter(brains, brain => brain instanceof Pilot)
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
		const seat = this.seatAt(slot, at, kindOf(slot, f64(this.kinds, slot)))
		seat.fighter.pose(DT)
		const fort = Option.getOrUndefined(this.land.fort)
		if (fort?.active === true) fort.carriage.board(seat.fighter)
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
		Option.map(this.pilot(slot), pilot => {
			pilot.leaves()
		})
	}

	private forget(slot: number) {
		for (const mind of this.minds) mind.forget(slot)
		// A friend who reconnects must not keep aiming at a fighter replaced while away.
		for (const seat of Array.getSomes(this.seats)) {
			seat.fighter.leaves(slot, this.nobody)
			if (seat.brain instanceof Pilot) seat.brain.input.leaves(slot)
		}
	}

	private pilot(slot: number) {
		return pipe(
			Option.flatten(Array.get(this.seats, slot)),
			Option.map(seat => seat.brain),
			Option.filter(brain => brain instanceof Pilot)
		)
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

	// Whom a drawn hand has it does not leave for another. A friend has the one he is in the middle of a blow at or on the
	// rope to, or is locked on. Else it is the nearest.
	private select(me: Fighter, brain: Mind | Pilot) {
		if (brain instanceof Mind) {
			const whom: number = me.drawn.holds ? me.drawn.whom : brain.target
			return Option.orElse(this.fighter(whom), () => this.nearest(me))
		}
		return pipe(
			holds(me),
			Option.orElse(() =>
				Option.filter(this.enemy(brain.input.lock), other => !other.dead && floorDistance(me, other) <= SIGHT * SIGHT)
			),
			Option.orElse(() => this.nearest(me))
		)
	}

	private turn(me: Fighter, to: Option.Option<Fighter>) {
		me.turnTo(Option.getOrElse(to, Function.constant(this.nobody)), this.nobody)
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

	private think(mind: Mind) {
		const me: Fighter = mind.me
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
			if (!Array.every(Array.fromIterable(page.subarray(from, from + this.stride)), isFiniteNumber)) {
				this.replace(seat.fighter)
			}
		}
	}

	// Has the land ahead of one of them surveyed a little further.
	scout() {
		Option.map(Option.all([this.land.country, Array.get(this.present, this.tick % this.present.length)]), pair => {
			const at: Vec = pair[1].fighter.place
			pair[0].scout(at.x, at.z)
		})
	}

	private prepare() {
		for (const seat of this.present) {
			if (!seat.fighter.sound) this.replace(seat.fighter)
		}
		this.pairUp()
	}

	private carry() {
		const fort = Option.getOrUndefined(this.land.fort)
		if (fort?.active !== true) return
		for (const one of this.friends) {
			one.rider.move(one, fort.joints)
			fort.carriage.sweep(one)
		}
		return fort
	}

	step() {
		this.chronicle.pass()
		const fort = this.carry()
		this.prepare()
		const now = this.tick * MS
		for (const seat of this.present) {
			seat.fighter.contact.survey()
			this.turn(seat.fighter, this.select(seat.fighter, seat.brain))
		}
		for (const pilot of this.pilots) pilot.listen(now)
		for (const mind of this.minds) this.think(mind)
		for (const pilot of this.pilots) pilot.step(now)
		this.move()
		for (const seat of this.present) seat.fighter.settle()
		for (const pilot of this.pilots) pilot.settle(now)
		for (const mind of this.minds) mind.settle()
		fort?.fight(this.friends)
	}

	// All bodies one step on, out of each other and of the walls, and then what their edges meet.
	private move() {
		this.chronicle.run()
		const clock = this.tick / HZ
		for (const seat of this.present) seat.fighter.advance(DT, clock)
		for (const seat of this.present) seat.fighter.free()
		this.separate(Array.take(this.pairs, this.near))
		this.strike()
		this.end()
	}

	private separate(near: readonly Pair[]) {
		const [rivals, allies] = Array.partition(
			near,
			Filter.fromPredicate((pair: Pair) => pair.rivals)
		)
		for (const pair of allies) pair.give()
		for (const seat of this.present) footing(seat.fighter)
		for (const pair of rivals) pair.give()
		for (const seat of this.present) if (seat.fighter.rig.build.weapon.claw) seat.fighter.drawn.clutch()
		for (const nth of ROUNDS) if (!this.solve(near, nth)) break
	}

	private strike() {
		for (const seat of this.present) seat.swing.step(seat.fighter.kind.foe ? this.friends : this.foes)
	}

	private end() {
		for (const seat of this.present) {
			if (!seat.fighter.carved && Array.isReadonlyArrayNonEmpty(seat.fighter.contact.close)) seat.fighter.blade.free()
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
			if (seat.brain instanceof Pilot) seat.brain.forget()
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
		tape.keep(this, 'chronicle', 'alarms')
		tape.nums(this.on)
		tape.nums(this.kinds)
		tape.nums(this.grounds)
		tape.nums(this.ranks)
		// Keep each enemy's stream, even between a departure and the next arrival.
		for (const dice of this.dice) dice.keep(tape)
		if (options.loads) this.occupy()
		// Offline seats are saved only in the server archive, never on a phone.
		const kept = Array.getSomes(Array.map(sleeping, slot => this.seats[slot] ?? Option.none()))
		for (const slot of sleeping) {
			tape.seek(PRESENT + slot)
			tape.num(1)
		}
		const targets = Array.map([...this.present, ...kept], seat => {
			tape.seek(TARGETS + seat.fighter.slot)
			const target = tape.num(seat.fighter.foe.slot)
			tape.seek(SEATS + seat.fighter.slot * this.stride)
			seat.keep(tape)
			return target
		})
		if (options.loads) {
			for (const pair of Array.zip(this.present, targets)) this.turn(pair[0].fighter, this.there(pair[1]))
		}
	}

	// Somebody in every place that is taken, before he is told who he is.
	private occupy() {
		forRange(0, ACTORS, slot => {
			const kind = kindOf(slot, f64(this.kinds, slot))
			if (this.on[slot] !== 1 || Option.exists(this.fighter(slot), fighter => fighter.kind === kind)) return
			this.seats[slot] = Option.some(this.seatAt(slot, ORIGIN, kind))
		})
		this.gather()
	}

	save(page: Float64Array, sleeping: readonly number[] = []) {
		page.set(this.blank)
		this.keep(page, {loads: false}, sleeping)
	}

	load(page: Float64Array) {
		this.keep(page, {loads: true})
	}
}
