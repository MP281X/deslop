// The world a server and its phones share: the fight on its land, and how friends help each other up.
import {Array, Filter, Function, MutableHashSet, Number, Option, Predicate, Result, String, pipe} from 'effect'

import {ActorView} from './actor.ts'
import {Absences, isBoss, leaderOf} from './encounter.ts'
import type {Arena, BossHalf, Encounter} from './encounter.ts'
import {SimEvent} from './events.ts'
import {exactAtan2, exactCos, exactHypot, exactSin} from './exact.ts'
import {NAMES, enemyAt, moveOf, numberOfEnemy} from './kinds.ts'
import type {EnemyName} from './kinds.ts'
import {BODY_RADIUS} from './land.ts'
import type {Land, SpawnPoint} from './land.ts'
import {FIRST_POST, Many} from './many.ts'
import {clamp, forRange, isFiniteNumber, larger, smaller, u32} from './math.ts'
import {Manner} from './mind.ts'
import {SETTLEMENTS} from './settlements.ts'
import {Way} from './solid.ts'
import {Tape} from './tape.ts'
import {visible} from './terrain.ts'
import {Vec} from './vector.ts'
import type {Site} from './watershed.ts'
import {CLEAR} from './weather.ts'
import {ACTORS, COLOURS, ENEMIES, FRIENDS, HZ, Word} from './wire.ts'
import type {ActorInput} from './wire.ts'

// Shared timing, dashes, ground recovery, falls, wipes and hook landings must match on the phone and server.
// Store each half exactly, even in a Float64 tape.
const RULES = [0x3b_91_c4_29, 0x4f_d2_b0_6a] as const

// Flat +/-13 m court half-extent (leaving margin inside the 14 m terrace).
const COURT = 12.6

// Horizontal metres from a shrine altar centre at which a living hero clears it.
const ALTAR_REACH = 2.3
// Vertical tolerance in metres around the shrine bed for standing on or beside the plinth.
const ALTAR_HEIGHT = 1.8

// Metres nobody comes back within of an enemy.
const APART = 15
// How steep a place may be to be put there, on a slippery roof less.
const STEEP = 0.84
// Metres beyond which nobody is drawn.
const UNSEEN = 130
// Outside both the landmark array and the packed country keys.
const DEV = -1
// Ticks an announced blow is believed in.
const BELIEVED = 180
const NEARBY = {max: 8, min: 0} as const
const BUSY = ['cut', 'heavy', 'charge', 'hurt', 'fall', 'dodge', 'leap', 'broken'] as const
const POSTS: readonly number[] = Array.range(FRIENDS, Number.decrement(ACTORS))
const ROUND = Array.makeBy(12, nth => (nth % 2 === 0 ? 1 : -1) * Math.ceil(nth / 2) * (Math.PI / 6))

// A friend this near for this many ticks lifts who lies there, with all his life; nothing touches him then for
// a moment. Nobody comes: he gets up by himself, some way off. Nobody stands within `party` metres of him, or of whoever
// lies that near: they all get up at once and meet their enemies anew.
export const AID = {hold: 180, immune: 240, max: 25, min: 15, party: 55, radius: 1.5, wait: 600, wipe: 100} as const

export function currentRules(page: Float64Array) {
	const [layout, rules] = page.subarray(-2)
	return layout === RULES[0] && rules === RULES[1]
}

type Spot = {readonly x: number; readonly y: number; readonly z: number}

function far(a: Spot, b: Spot) {
	return exactHypot(a.x - b.x, a.y - b.y, a.z - b.z)
}

// How a friend is off, beside what his body does.
export class Friend {
	// He does something that keeps him from helping.
	busy = false
	calm: SpawnPoint
	// His colour for as long as he keeps his place, -1 when nobody has it.
	colour = -1
	// Ticks he has lain there, whoever helps him, and for how long.
	down = 0
	helper = -1
	held = 0

	constructor(calm: SpawnPoint) {
		this.calm = calm
	}

	arrive(spot: SpawnPoint) {
		this.stand()
		this.calm = spot
	}

	wear(colour: number) {
		this.colour = colour
	}

	hinder() {
		this.busy = true
	}

	// Who stands is watched for where it was last calm.
	rest(view: ActorView) {
		this.calm = {x: view.x, y: view.y, yaw: view.yaw, z: view.z}
	}

	lie() {
		this.down = Number.increment(this.down)
	}

	stand() {
		this.down = 0
		this.held = 0
		this.helper = -1
	}

	helpedBy(slot: number) {
		if (slot !== this.helper) this.held = 0
		this.helper = slot
		if (slot >= 0) this.held = Number.increment(this.held)
	}

	keep(tape: Tape) {
		this.colour = tape.num(this.colour)
		this.helper = tape.num(this.helper)
		this.held = tape.num(this.held)
		this.down = tape.num(this.down)
		this.calm = {
			x: tape.num(this.calm.x),
			y: tape.num(this.calm.y),
			yaw: tape.num(this.calm.yaw),
			z: tape.num(this.calm.z)
		}
	}
}

// A blow an enemy has announced: which, how fast, from when, at whom, and until when to believe it.
export class EnemyPlan {
	move = 0
	rate = 1
	start = -1
	target = -1
	until = -1

	set(plan: {readonly move: number; readonly rate: number; readonly start: number; readonly target: number}) {
		this.move = plan.move
		this.rate = plan.rate
		this.start = plan.start
		this.target = plan.target
		this.until = plan.start + BELIEVED
	}

	copy(from: EnemyPlan) {
		this.set(from)
		this.until = from.until
	}

	drop() {
		this.until = -1
	}

	keep(tape: Tape) {
		this.move = tape.num(this.move)
		this.rate = tape.num(this.rate)
		this.start = tape.num(this.start)
		this.target = tape.num(this.target)
		this.until = tape.num(this.until)
	}
}

// So near its ground that it may come for him.
function isInReach(at: {readonly x: number; readonly z: number}, fight: Encounter, margin = 0) {
	return exactHypot(fight.at.x - at.x, fight.at.z - at.z) < fight.radius + leaderOf(fight).leash + margin
}

// Ticks since the last of them fell, 0 while one stands.
function downFor(party: readonly {readonly friend: Friend}[]) {
	return Array.reduce(party, Infinity, (least, one) => smaller(least, one.friend.down))
}

function isAlone(fight: Encounter, players: readonly ActorView[]) {
	return !isBoss(fight) && !Array.some(players, one => far(one, fight.at) < 55)
}

export class Game {
	// Somebody came or left: phones have to know before they replay the next step.
	changed = false
	readonly friends: readonly Friend[]
	readonly land: Land
	readonly m: Many
	readonly plan: readonly EnemyPlan[] = Array.makeBy(ENEMIES, () => new EnemyPlan())
	readonly size: number
	readonly sky = {...CLEAR}
	readonly v: readonly ActorView[] = Array.makeBy(ACTORS, () => new ActorView())
	private readonly absences = new Absences()
	private emit: Option.Option<(event: SimEvent) => void> = Option.none()
	private readonly sealList = Array.empty<number>()
	private readonly sealSet = MutableHashSet.empty<number>()
	private readonly way = new Way()

	constructor(land: Land) {
		// Replays share geometry, never mutable weather with the live simulation.
		this.land = {
			...land,
			exposure: (x, z, y) => land.exposure(x, z, y) * this.sky.wind,
			rain: seconds => larger(land.rain(seconds), this.sky.rain)
		}
		this.m = new Many({land: this.land, seed: 1655})
		this.friends = Array.makeBy(FRIENDS, () => new Friend(land.start.hero))
		const measure = new Tape(new Float64Array(0), {loads: false})
		measure.seek(this.m.size)
		this.keep(measure)
		this.size = measure.length
	}

	placeAhead(slot: number, sourceSlot: number, size: number) {
		const reach = clamp(size * 4, 4.5, 5.9)
		return Option.flatMap(this.m.fighter(sourceSlot), me => {
			me.contact.survey()
			const way = pipe(
				ROUND,
				Array.map(by => ({free: me.contact.runway(me.yaw + by, reach), yaw: me.yaw + by})),
				Array.reduce({free: 0, yaw: me.yaw}, (best, next) => (next.free > best.free ? next : best))
			)
			return this.place(
				{
					x: me.place.x + exactSin(way.yaw) * way.free,
					y: me.place.y + reach,
					yaw: way.yaw + Math.PI,
					z: me.place.z + exactCos(way.yaw) * way.free
				},
				slot,
				{max: 18, min: 0, mountain: true}
			)
		})
	}

	private replaceable(slot: number) {
		return this.m.grounds[slot] !== DEV && enemyAt(u32(this.m.kinds, slot)).role !== 'boss'
	}
	get canSpawn() {
		return Array.some(POSTS, slot => this.m.on[slot] !== 1 || this.replaceable(slot))
	}
	// A Dev foe has no patrol ground. Never evict another one or a landmark boss.
	private vacancy() {
		return pipe(
			POSTS,
			Array.findFirst(n => this.m.on[n] !== 1),
			Option.getOrElse(
				() =>
					Array.reduce(POSTS, {distance: -1, slot: -1}, (best, n) => {
						const foe = this.v[n]
						if (Predicate.isUndefined(foe) || !this.replaceable(n)) return best
						const distance = Array.reduce(this.here, Infinity, (d, player) => smaller(d, far(player.view, foe)))
						return distance > best.distance ? {distance, slot: n} : best
					}).slot
			)
		)
	}

	// True if it also took the caller to the fight.
	spawnAhead(sourceSlot: number, name: typeof EnemyName.Type) {
		return Option.match(this.lairOf(name, sourceSlot), {
			onNone: () => {
				this.bringAhead(sourceSlot, name)
				return false
			},
			onSome: fight => this.visit(sourceSlot, fight)
		})
	}
	private bringAhead(sourceSlot: number, name: typeof EnemyName.Type) {
		const kind = numberOfEnemy(name)
		const size = enemyAt(kind).build.k
		const slot = this.vacancy()
		if (slot < 0) return
		const spot = this.placeAhead(slot, sourceSlot, size)
		if (Option.isNone(spot)) return
		if (this.m.on[slot] === 1) this.leave(slot)
		this.join(slot, spot, {ground: DEV, kind})
	}

	private lairOf(name: typeof EnemyName.Type, sourceSlot: number) {
		const from = this.v[sourceSlot]
		if (Predicate.isUndefined(from) || (name !== 'sentinel' && name !== 'stalker')) return Option.none<Encounter>()
		return pipe(
			this.land.encounters,
			Array.findFirst(fight => Option.isSome(fight.arena) && fight.population[0] === name),
			Option.orElse(() =>
				Option.flatMap(this.land.country, country => Option.fromUndefinedOr(country.arena(name, from.x, from.z)))
			)
		)
	}

	// Takes him to where a boss is met, face to face. Whoever fights it already goes on with the same one.
	private visit(sourceSlot: number, fight: Encounter) {
		const seated = Array.findFirst(POSTS, slot => this.v[slot]?.on === true && this.m.grounds[slot] === fight.key)
		const lives = Option.exists(seated, slot => this.v[slot]?.dead === false)
		const slot = Option.getOrElse(seated, () => this.vacancy())
		if (slot < 0 || this.m.on[sourceSlot] !== 1) return false
		return pipe(
			fight.arena,
			Option.flatMap(arena => this.place(arena.approach, sourceSlot, NEARBY)),
			Option.exists(spot => {
				if (!lives) {
					if (this.m.on[slot] === 1) this.leave(slot)
					this.settle(slot, fight)
				}
				const foe = this.v[slot] ?? new ActorView()
				const at = {...spot, yaw: exactAtan2(foe.x - spot.x, foe.z - spot.z)}
				if (this.v[sourceSlot]?.dead === true) this.raise(sourceSlot, Option.some(at))
				else this.m.relocate(sourceSlot, at)
				this.read()
				return true
			})
		)
	}

	// Dev only: the living one of these nearest to him begins its second half, or its fight from the start.
	turn(sourceSlot: number, name: typeof EnemyName.Type, half: typeof BossHalf.Type) {
		const from = this.v[sourceSlot]
		if (Predicate.isUndefined(from) || enemyAt(numberOfEnemy(name)).role !== 'boss') return
		const nearest = Array.reduce(POSTS, {far: UNSEEN, slot: -1}, (best, slot) => {
			const foe = this.v[slot]
			if (foe?.on !== true || foe.dead || enemyAt(u32(this.m.kinds, slot)).name !== name) return best
			const away = far(from, foe)
			return away < best.far ? {far: away, slot} : best
		})
		if (nearest.slot < 0) return
		if (half === 'first') {
			this.renew(nearest.slot)
			return
		}
		Option.map(this.m.fighter(nearest.slot), foe => {
			foe.rehearse()
		})
		this.read()
	}

	read() {
		Array.forEach(this.v, (view, slot) => {
			this.m.view(slot, view)
		})
	}

	// Flat enough to stand on, nothing stands in the way, and nobody.
	private open(x: number, z: number, y: number, skip: number, limit = STEEP) {
		if (!isFiniteNumber(y) || this.land.water(x, z) > y || this.steep(x, z, y, limit)) return false
		return !this.isBarred(x, z, y) && !this.isTaken(x, z, skip)
	}

	private isBarred(x: number, z: number, y: number) {
		return Array.some(
			this.land.near(x, z, Number.increment(BODY_RADIUS)),
			solid =>
				solid.y1 > y &&
				solid.y0 <= y + 2.05 &&
				(solid.away(x, z, this.way).d < BODY_RADIUS || solid.gap(x, Number.increment(y), z, this.way).d < BODY_RADIUS)
		)
	}

	private isTaken(x: number, z: number, skip: number) {
		const spacing = skip < FRIENDS && this.m.on[skip] !== 1 ? 2.2 : 1.1
		return Array.some(this.v, (view, slot) => slot !== skip && view.on && exactHypot(x - view.x, z - view.z) < spacing)
	}

	private steep(x: number, z: number, y: number, limit: number) {
		const most = limit * 0.6
		return !(
			exactHypot(
				this.land.floor(x + 0.3, z, y) - this.land.floor(x - 0.3, z, y),
				this.land.floor(x, z + 0.3, y) - this.land.floor(x, z - 0.3, y)
			) <= most
		)
	}

	// The first free place on ever wider rings round a point.
	place(
		at: SpawnPoint,
		slot: number,
		reach: {
			readonly accepts?: (spot: SpawnPoint) => boolean
			readonly bearing?: number
			readonly max: number
			readonly min: number
			readonly mountain?: boolean
			readonly peaceful?: boolean
			readonly safe?: boolean
		}
	) {
		return Array.findFirst(Array.range(0, 639), nth => {
			const radius = reach.min + ((reach.max - reach.min) * Math.floor(nth / 32)) / 19
			// Try beside the first player before placing a newcomer in front of their lens.
			const angle =
				slot < FRIENDS && this.m.on[slot] !== 1 && nth % 32 === 0
					? at.yaw + Math.PI / 2
					: nth * 2.39996323 + (reach.bearing ?? slot * 1.272)
			const x = at.x + radius * exactSin(angle)
			const z = at.z + radius * exactCos(angle)
			return Option.liftPredicate(
				{x, y: this.land.floor(x, z, at.y), yaw: at.yaw, z} satisfies SpawnPoint,
				spot =>
					(reach.peaceful !== true || this.isPeaceful(spot)) &&
					(reach.safe !== true || !this.hasEnemyNear(spot)) &&
					this.open(x, z, spot.y, slot, reach.mountain === true ? 1.03 : STEEP) &&
					(reach.accepts?.(spot) ?? true)
			)
		})
	}

	cleared(key: number) {
		return MutableHashSet.has(this.sealSet, key)
	}

	seals() {
		return this.sealList
	}

	// Shared progression is authoritative, never rolled back with predicted inputs.
	syncSeals(keys: readonly number[]) {
		this.sealList.length = 0
		MutableHashSet.clear(this.sealSet)
		for (const key of keys) this.clearSeal(key)
	}

	private clearSeal(key: number) {
		if (this.cleared(key)) return
		MutableHashSet.add(this.sealSet, key)
		this.sealList[this.sealList.length] = key
	}

	// A guard does not come back to a cleared trial. A boss does in time: its key only marks the map.
	private isOver(fight: Encounter) {
		return !isBoss(fight) && this.cleared(fight.key)
	}

	// A trial is over once its guard has fallen, or somebody alive has reached the altar. A boss is beaten once it falls.
	private checkDefeats() {
		for (const slot of POSTS) {
			const foe = this.v[slot]
			const fight = foe?.on === true && foe.dead ? this.m.ground(slot) : undefined
			if (
				Predicate.isNotUndefined(fight) &&
				(isBoss(fight) || Option.exists(fight.site, site => SETTLEMENTS[site.kind].trial))
			) {
				this.clearSeal(fight.key)
			}
		}
		for (const one of this.here) {
			if (!one.view.dead) this.touchAltar(one.view)
		}
	}

	private touchAltar(at: ActorView) {
		Option.getOrUndefined(this.land.country)?.nearby(at.x, at.z, ALTAR_REACH, site => {
			if (!SETTLEMENTS[site.kind].trial || this.cleared(site.key) || Math.abs(at.y - site.y) > ALTAR_HEIGHT) return
			this.clearSeal(site.key)
			for (const slot of POSTS) if (this.v[slot]?.on === true && this.m.grounds[slot] === site.key) this.leave(slot)
		})
	}

	travel(slot: number, key: number) {
		if (!this.cleared(key) || this.v[slot]?.dead === true) return false
		const site = Option.getOrUndefined(this.land.country)?.site(key)
		if (Predicate.isUndefined(site) || !SETTLEMENTS[site.kind].trial) return false
		return this.arriveFacing(slot, {...site, yaw: exactAtan2(site.at.x - site.x, site.at.z - site.z)}, {shrine: true})
	}

	meet(slot: number, target: number) {
		const at = this.v[target]
		return at?.on === true && this.arriveFacing(slot, at, {shrine: false})
	}

	// Prefer a face-to-face arrival. Leave room behind the traveller for
	// the view, and don't put a wall between the two players.
	private arriveFacing(slot: number, at: SpawnPoint, options: {readonly shrine: boolean}) {
		if (this.m.on[slot] !== 1) return false
		const height = options.shrine ? 1.2 : 0
		const focus = new Vec(at.x, at.y + height, at.z)
		const eye = new Vec()
		const back = new Vec()
		return Option.exists(this.m.fighter(slot), me => {
			const firm = (spot: SpawnPoint) =>
				Math.abs(spot.y - at.y) < 3 &&
				spot.y >= this.land.ground(spot.x, spot.z) &&
				this.land.roof(spot.x, spot.z, spot.y) >= spot.y + 2.05 &&
				me.ground.height(spot.x, spot.z, spot.y) === spot.y &&
				me.ground.stable(spot.x, spot.y, spot.z)
			return pipe(
				this.place(at, slot, {
					accepts: spot =>
						firm(spot) &&
						visible(
							this.land,
							focus,
							eye.put(spot.x, spot.y + height, spot.z).add(back.put(spot.x - at.x, 0, spot.z - at.z).unit(), 4)
						),
					bearing: at.yaw,
					max: options.shrine ? 11 : NEARBY.max,
					min: options.shrine ? 2.8 : AID.radius,
					safe: options.shrine
				}),
				Option.orElse(() =>
					options.shrine
						? this.place(at, slot, {accepts: firm, bearing: at.yaw, max: 16, min: 2.8, safe: true})
						: Option.none()
				),
				Option.exists(spot => {
					this.m.relocate(slot, {...spot, yaw: exactAtan2(at.x - spot.x, at.z - spot.z)})
					this.read()
					return true
				})
			)
		})
	}

	join(slot: number, at = this.threshold(slot), post = FIRST_POST) {
		if (this.m.on[slot] === 1) return true
		return Option.exists(at, spot => {
			this.m.join(slot, spot, post)
			this.read()
			this.friends[slot]?.arrive(spot)
			this.dye(slot)
			this.changed = true
			return true
		})
	}

	// Only a genuinely new seat draws a location. Replays receive the exact pose.
	arrive(slot: number, random: number) {
		const start = Option.getOrUndefined(this.land.country)?.start(
			random,
			spot =>
				this.isPeaceful(spot) &&
				this.open(spot.x, spot.z, spot.y, slot) &&
				Array.isReadonlyArrayEmpty(this.land.near(spot.x, spot.z, 1.8))
		)
		// Only the Lagoon has a fixed threshold. Never silently relocate a
		// Highland arrival to the cove when its surveyed approach is busy.
		return this.join(slot, start ?? this.threshold(slot))
	}
	// Where all begin, away from an enemy who strayed there. In a land without grounds one waits there.
	private threshold(slot: number) {
		const start = this.land.start.hero
		const peaceful = Array.isReadonlyArrayNonEmpty(this.land.encounters)
		return pipe(
			this.place(start, slot, {max: 12, min: 0, peaceful}),
			// A crowded cove can exhaust the near shore before every friend has a seat.
			Option.orElse(() =>
				this.isPeaceful(start) ? this.place(start, slot, {max: 20, min: 0, peaceful}) : Option.none()
			),
			Option.orElse(() => this.place(start, slot, {max: 12, min: 0})),
			Option.orElse(() => this.place(start, slot, {max: 20, min: 0}))
		)
	}

	// Not in this copy, but still in the world. No help outlasts either of the two.
	hide(slot: number) {
		this.m.leave(slot)
		this.v[slot]?.hide()
		Array.forEach(this.friends, (friend, nth) => {
			if (nth === slot || friend.helper === slot) friend.helpedBy(-1)
		})
	}

	leave(slot: number) {
		this.plan[slot - FRIENDS]?.drop()
		this.hide(slot)
		this.changed = true
	}

	// He will not come back: his colour is free.
	free(slot: number) {
		this.leave(slot)
		const friend = this.friends[slot]
		friend?.wear(-1)
	}

	// His place was kept. Away for long, only move to nearby safe ground if an enemy is right on top of him.
	resume(slot: number, options: {readonly arrives: boolean}) {
		if (this.m.on[slot] !== 1) this.m.resume(slot)
		this.read()
		this.changed = true
		const view = this.v[slot]
		if (!options.arrives || view?.on !== true || view.dead || !this.hasEnemyNear(view)) return
		this.m.raise(slot, view.hp, this.safeSpot(slot, view), AID.immune)
		this.read()
	}

	// Returning after a seat expired: restore his last world spot (or nearest safe ground 15 m away if enemies sit on it).
	rejoin(slot: number, saved: {readonly at: SpawnPoint; readonly calm: SpawnPoint; readonly colour: number}) {
		if (this.m.on[slot] === 1) return true
		const spot = Option.orElse(this.returnSpot(slot, saved), () => this.threshold(slot))
		if (!this.join(slot, spot)) return false
		const friend = this.friends[slot]
		if (Predicate.isNotUndefined(friend)) {
			friend.calm = saved.calm
			if (
				saved.colour >= 0 &&
				!Array.some(this.friends, (other, nth) => nth !== slot && other.colour === saved.colour)
			) {
				friend.wear(saved.colour)
			}
		}
		return true
	}

	private returnSpot(slot: number, saved: {readonly at: SpawnPoint; readonly calm: SpawnPoint}) {
		if (this.hasEnemyNear(saved.at)) return this.safeSpot(slot, saved.at, saved.calm)
		if (this.open(saved.at.x, saved.at.z, saved.at.y, slot)) return Option.some(saved.at)
		return Option.orElse(this.place(saved.at, slot, NEARBY), () => this.place(saved.at, slot, {max: 20, min: 0}))
	}

	private hasEnemyNear(at: {readonly x: number; readonly z: number}) {
		return Array.some(
			this.v,
			(foe, slot) => slot >= FRIENDS && foe.on && !foe.dead && exactHypot(foe.x - at.x, foe.z - at.z) < APART
		)
	}

	// No enemy there, nor one that would come.
	private isPeaceful(at: {readonly x: number; readonly z: number}) {
		const near = {fight: false}
		this.fightsNear(at, fight => {
			if (!this.isOver(fight) && isInReach(at, fight, 2)) near.fight = true
		})
		return !near.fight && !this.hasEnemyNear(at)
	}

	// Nearest safe ground ~15 m away when reconnecting into an active fight, without resetting to world origin.
	private safeSpot(slot: number, at: SpawnPoint, calm = this.friends[slot]?.calm) {
		return pipe(
			this.place(at, slot, {...AID, peaceful: true}),
			Option.orElse(() => this.place(at, slot, {max: 35, min: APART, safe: true})),
			Option.orElse(() =>
				Predicate.isNotUndefined(calm) ? this.place(calm, slot, {...NEARBY, safe: true}) : Option.none()
			),
			Option.orElse(() => this.place(at, slot, {max: 20, min: 0}))
		)
	}

	// Where the boss he fell to is met again.
	private approach(slot: number, view: ActorView) {
		const near = {arena: Option.none<Arena>()}
		this.fightsNear(view, fight => {
			if (Option.isSome(fight.arena) && isInReach(view, fight)) near.arena = fight.arena
		})
		return Option.flatMap(near.arena, arena => this.place(arena.approach, slot, {...NEARBY, peaceful: true}))
	}

	// Before the arena he fell in, else some way off, else where he was last left in peace, else where all begin.
	private refuge(slot: number, view: ActorView) {
		const calm = this.friends[slot]?.calm ?? this.land.start.hero
		return pipe(
			this.approach(slot, view),
			Option.orElse(() => this.place(view, slot, {...AID, peaceful: true})),
			Option.orElse(() => this.place(calm, slot, {...NEARBY, peaceful: true})),
			// Tiled patrols can cover both the old 25 m refuge ring and
			// the last calm point. Search beyond the leash before leaving
			// the district; never send a highland wipe back to the Lagoon.
			Option.orElse(() =>
				Option.isSome(this.land.country)
					? this.place(view, slot, {max: 65, min: AID.max, peaceful: true})
					: Option.none()
			),
			Option.orElse(() =>
				Option.isSome(this.land.country)
					? this.safeSpot(slot, view, calm)
					: this.place(this.land.start.hero, slot, NEARBY)
			)
		)
	}

	// The first colour nobody here wears, then one kept for somebody away.
	private dye(slot: number) {
		const friend = this.friends[slot]
		if (Predicate.isUndefined(friend)) return
		const others = Array.filterMap(this.friends, (other, nth) => {
			const weight = this.m.on[nth] === 1 ? FRIENDS * 2 : 2
			return nth !== slot && other.colour >= 0 ? Result.succeed({colour: other.colour, weight}) : Result.failVoid
		})
		friend.colour = Array.reduce(
			Array.range(0, Number.decrement(FRIENDS)),
			{colour: 0, cost: Infinity},
			(best, colour) => {
				const cost = Number.sumAll(
					Array.map(others, other => {
						if (other.colour % COLOURS !== colour % COLOURS) return 0
						return other.weight + (other.colour === colour ? 1 : 0)
					})
				)
				return cost < best.cost ? {colour, cost} : best
			}
		).colour
	}

	start(players: number, enemies = Array.isReadonlyArrayEmpty(this.land.encounters) ? 1 : 0) {
		forRange(0, players, slot => {
			this.join(slot)
		})
		forRange(FRIENDS, FRIENDS + enemies, slot => {
			this.join(
				slot,
				enemies === 1 ? Option.some(this.land.start.foe) : this.place(this.land.start.hero, slot, {max: 7.5, min: 3.8})
			)
		})
	}

	// Only the authoritative world brings a new opponent into play. Replays
	// may contain just one corner of the world and must not invent a second copy.
	encounter() {
		this.checkDefeats()
		const players = Array.filterMap(this.here, one => (one.view.dead ? Result.failVoid : Result.succeed(one.view)))
		for (const slot of POSTS) this.dismiss(slot, players)
		for (const player of players) {
			this.fightsNear(player, fight => {
				if (this.isWaking(fight, player, players)) this.muster(fight, players)
			})
		}
	}

	private fightsNear(at: {readonly x: number; readonly z: number}, see: (fight: Encounter) => void) {
		Array.forEach(this.land.encounters, see)
		Option.getOrUndefined(this.land.country)?.watch(at.x, at.z, see)
	}

	// A boss is looked after at every step, all others ten times a second.
	private isDue(fight: Encounter) {
		return isBoss(fight) || this.m.tick % 12 === 0
	}

	// Away goes who is lost or left alone, and who has fallen once nobody is there to see it. A boss never while
	// somebody can see him, and for some time once he is beaten.
	private dismiss(slot: number, players: readonly ActorView[]) {
		const fight = this.m.ground(slot)
		const foe = this.v[slot]
		if (foe?.on !== true || Predicate.isUndefined(fight) || !this.isDue(fight)) return
		if (isAlone(fight, players) || (foe.dead ? this.isGone(slot, fight, players) : this.isLost(foe, fight))) {
			this.leave(slot)
		} else if (isBoss(fight) && foe.dead) {
			this.absences.put(fight.key, this.m.tick + leaderOf(fight).away * HZ)
		}
	}

	// Whether a fallen one has dissolved and may go.
	private isGone(slot: number, fight: Encounter, players: readonly ActorView[]) {
		if (!Option.exists(this.m.fighter(slot), body => body.ink >= 1)) return false
		const foe = this.v[slot]
		return (
			isBoss(fight) ||
			this.isOver(fight) ||
			Predicate.isUndefined(foe) ||
			!(
				Array.some(players, one => far(one, fight.at) < 22) ||
				Array.some(this.v, (who, n) => n < FRIENDS && who.on && far(who, foe) < fight.radius + 2)
			)
		)
	}

	// Whether they are at home, and somebody is near enough to wake them but nobody so near as to see them appear.
	private isWaking(fight: Encounter, player: ActorView, players: readonly ActorView[]) {
		return (
			far(player, fight.at) < fight.wakes &&
			Math.abs(player.y - fight.at.y) < fight.height &&
			this.isDue(fight) &&
			!this.isOver(fight) &&
			!this.absences.has(fight.key, this.m.tick) &&
			!Array.some(POSTS, slot => this.v[slot]?.on === true && this.m.grounds[slot] === fight.key) &&
			!Array.some(players, one => far(one, fight.at) < fight.clear)
		)
	}

	private muster(fight: Encounter, players: readonly ActorView[]) {
		const court = Option.getOrUndefined(fight.site)
		if (Predicate.isNotUndefined(court) && fight.population.length > 1) {
			Array.forEach(this.districtSpots(court, fight.at, fight.population.length, players), (spot, nth) => {
				this.claimSlot(slot => {
					const name = fight.population[nth] ?? fight.population[0]
					this.join(slot, Option.some(spot), {ground: fight.key, kind: numberOfEnemy(name)})
				})
			})
		} else {
			this.claimSlot(slot => {
				this.settle(slot, fight)
			})
		}
	}

	private settle(slot: number, fight: Encounter) {
		const at = this.isTaken(fight.at.x, fight.at.z, slot) ? this.place(fight.at, slot, NEARBY) : Option.some(fight.at)
		this.join(slot, at, {ground: fight.key, kind: numberOfEnemy(fight.population[0])})
	}

	private claimSlot(fill: (slot: number) => void) {
		pipe(
			Array.findFirst(POSTS, slot => this.v[slot]?.on !== true),
			Option.orElse(() => this.unwatched()),
			Option.map(slot => {
				if (this.v[slot]?.on === true) this.leave(slot)
				fill(slot)
			})
		)
	}

	// Deterministic open placements across a major district's flat +/-13 m court, avoiding buildings and crowding.
	private districtSpots(site: Site, home: SpawnPoint, count: number, players: readonly ActorView[], skip = ACTORS) {
		const walls = Array.filter(
			this.land.near(site.x, site.z, COURT + 3),
			solid => solid.y1 > site.y && solid.y0 <= site.y + 2.2
		)
		const way = this.way
		function freeOfWalls(x: number, z: number, y: number, clearance: number) {
			return !Array.some(
				walls,
				solid =>
					solid.beside(x, z, clearance) &&
					(solid.away(x, z, way).d < clearance || solid.gap(x, Number.increment(y), z, way).d < clearance)
			)
		}
		const homeY = this.land.floor(home.x, home.z, site.y)
		const initial: readonly SpawnPoint[] =
			isFiniteNumber(homeY) &&
			Math.abs(homeY - site.y) <= 0.08 &&
			this.land.water(home.x, home.z) <= homeY &&
			freeOfWalls(home.x, home.z, homeY, BODY_RADIUS) &&
			!this.isTaken(home.x, home.z, skip) &&
			!Array.some(players, one => exactHypot(home.x - one.x, home.z - one.z) < 8)
				? [{...home, y: homeY}]
				: []
		const u0 = (site.seed * 13.7) % 1
		const v0 = (site.seed * 29.3) % 1
		// R2 low-discrepancy sequence across the flat square, relaxing clearances only if a crowded court needs fallback.
		const candidates = Array.range(1, 96)
		const spots = Array.fromIterable(initial)
		for (const pass of [
			{clearance: 1, gap: 3, playerGap: 8},
			{clearance: 0.65, gap: 2, playerGap: 4.5},
			{clearance: 0.45, gap: 1.4, playerGap: 2.5}
		] as const) {
			if (spots.length >= count) break
			for (const nth of candidates) {
				if (spots.length >= count) break
				const u = (u0 + nth * 0.7548776662466927) % 1
				const v = (v0 + nth * 0.5698402909980532) % 1
				const x = site.x + Number.decrement(u * 2) * COURT
				const z = site.z + Number.decrement(v * 2) * COURT
				const y = this.land.floor(x, z, site.y)
				if (
					isFiniteNumber(y) &&
					Math.abs(y - site.y) <= 0.08 &&
					this.land.water(x, z) <= y &&
					!this.steep(x, z, y, STEEP) &&
					freeOfWalls(x, z, y, pass.clearance) &&
					!this.isTaken(x, z, skip) &&
					!Array.some(spots, placed => exactHypot(x - placed.x, z - placed.z) < pass.gap) &&
					!Array.some(players, one => exactHypot(x - one.x, z - one.z) < pass.playerGap)
				) {
					spots[spots.length] = {x, y, yaw: exactAtan2(x - site.x, z - site.z), z}
				}
			}
		}
		return spots
	}

	// One whom nobody can see any more gives up his place: more live in the country than can be about at once. A boss
	// somebody has wounded keeps his.
	private unwatched() {
		return Array.findFirst(POSTS, slot => {
			const foe = this.v[slot]
			if (Predicate.isUndefined(foe) || this.m.grounds[slot] === DEV || this.isSeen(foe)) return false
			return foe.dead || foe.hp >= foe.full || enemyAt(u32(this.m.kinds, slot)).role !== 'boss'
		})
	}

	// It cannot find its way back to its ground, and nobody is near enough to see it go.
	private isLost(foe: ActorView, fight: Encounter) {
		return far(foe, fight.at) > fight.radius + 4 && !this.isSeen(foe)
	}

	private isSeen(foe: ActorView) {
		return Array.some(this.v, (who, nth) => nth < FRIENDS && who.on && far(who, foe) < UNSEEN)
	}

	private hear(event: SimEvent) {
		const plan = this.plan[event.source - FRIENDS]
		if (event.n === 'plan') {
			plan?.set({move: moveOf(event.m), rate: event.rate, start: event.start, target: event.target})
		} else if (event.n === 'unplan') {
			plan?.drop()
		}
		if (event.n === 'hit' || (event.n === 'block' && event.harm > 0)) this.keepBusy(event.target)
		if (event.n === 'cut' || event.n === 'charge' || event.n === 'heavy') this.keepBusy(event.source)
		this.tell(event)
	}

	private tell(event: SimEvent) {
		Option.map(this.emit, emit => {
			emit(event)
		})
	}

	private keepBusy(slot: number) {
		this.friends[slot]?.hinder()
	}

	step(inputs: readonly ActorInput[], emit: Option.Option<(event: SimEvent) => void> = Option.none()) {
		this.emit = emit
		for (const friend of this.friends) friend.busy = false
		const before: number = this.m.events.head
		Array.forEach(inputs, (input, slot) => {
			if (this.m.on[slot] !== 1) return
			if (input.word === clamp(input.word, Word.Cut, Word.Heavy) || input.word === Word.Hook) this.keepBusy(slot)
			this.m.hear(slot, input)
		})
		this.m.step()
		forRange(before, this.m.events.head, nth => {
			this.hear(this.m.events.list[nth % this.m.events.list.length] ?? new SimEvent())
		})
		this.read()
		this.assist()
		this.emit = Option.none()
	}

	private raise(slot: number, at: Option.Option<SpawnPoint>, by = -1) {
		const view = this.v[slot] ?? new ActorView()
		const friend = Array.get(this.friends, slot)
		const lifted = Option.isSome(friend)
		this.m.raise(slot, view.full, at, lifted ? AID.immune : 0)
		this.read()
		Option.map(friend, one => {
			one.stand()
		})
		const event = new SimEvent()
		event.n = 'raise'
		event.tick = this.m.tick
		event.source = by
		event.target = slot
		event.at.put(view.x, view.y, view.z)
		this.tell(event)
	}

	private watch(friend: Friend, view: ActorView) {
		if (view.dead) {
			friend.lie()
			return
		}
		const move = NAMES[view.move] ?? ''
		if (Array.some(BUSY, name => String.includes(move, name))) friend.hinder()
		if (!friend.busy && this.isPeaceful(view)) friend.rest(view)
	}

	private get here() {
		return Array.filterMap(this.friends, (friend, slot) => {
			const view = this.v[slot]
			return view?.on === true ? Result.succeed({friend, slot, view}) : Result.failVoid
		})
	}

	// Those and everybody within reach of help, from one to the next: whoever is far off fights on his own.
	private party(from: Game['here'], others: Game['here']): Game['here'] {
		if (Array.isReadonlyArrayEmpty(from)) return from
		const [near, apart] = Array.partition(
			others,
			Filter.fromPredicate(other => Array.some(from, one => far(one.view, other.view) < AID.party))
		)
		return [...from, ...this.party(near, apart)]
	}

	private partyOf(slot: number, here: Game['here']) {
		const [own, others] = Array.partition(
			here,
			Filter.fromPredicate(one => one.slot === slot)
		)
		return this.party(own, others)
	}

	// The last moment a wipe or a lone player's timeout can still be averted.
	untilRise(slot: number) {
		const down = this.friends[slot]?.down ?? 0
		if (down === 0) return Infinity
		const all = downFor(this.partyOf(slot, this.here))
		return smaller(AID.wait - down, all > 0 ? AID.wipe - all : Infinity) / HZ
	}

	private assist() {
		const here = this.here
		for (const one of here) this.watch(one.friend, one.view)
		for (const one of here) {
			// Whoever was just raised with his party stands.
			if (one.friend.down > 0) this.await(one, this.partyOf(one.slot, here))
		}
	}

	private await(one: Game['here'][number], party: Game['here']) {
		const down = downFor(party)
		if (down >= AID.wipe) this.startOver(party)
		else if (down === 0) this.help(one.friend, one.slot, one.view)
		else if (one.friend.down >= AID.wait) this.rise(one.slot, one.view)
	}

	private startOver(party: Game['here']) {
		const fallen = Array.map(party, one => ({x: one.view.x, y: one.view.y, z: one.view.z}))
		// Their enemies first: one that strayed would still stand where they are to get up.
		for (const slot of POSTS) {
			const foe = this.v[slot]
			// A wipe does not bring back the boss or shrine guardian they had beaten.
			const boss = enemyAt(u32(this.m.kinds, slot)).role === 'boss'
			const beaten = foe?.dead === true && (boss || this.cleared(this.m.grounds[slot] ?? DEV))
			if (foe?.on === true && !beaten && this.fought(slot, foe, fallen)) this.renew(slot)
		}
		for (const one of party) this.rise(one.slot, one.view)
	}

	// Close to where one of them lies, or a boss on whose ground he does.
	private fought(slot: number, foe: ActorView, fallen: readonly Spot[]) {
		const fight = this.m.ground(slot)
		return Array.some(
			fallen,
			spot => far(spot, foe) < 12 || (Predicate.isNotUndefined(fight) && isBoss(fight) && isInReach(spot, fight))
		)
	}

	// Whole again, on its own ground: where it is raised is where it keeps to.
	private renew(slot: number) {
		const foe = this.v[slot] ?? new ActorView()
		const fight = this.m.ground(slot)
		const spot = fight?.at ?? {x: foe.x, y: foe.y, yaw: foe.yaw, z: foe.z}
		const court = Option.filter(fight?.site ?? Option.none(), site => !SETTLEMENTS[site.kind].trial)
		this.raise(
			slot,
			pipe(
				court,
				Option.flatMap(site => Array.head(this.districtSpots(site, spot, 1, [], slot))),
				Option.orElse(() => this.place(spot, slot, NEARBY))
			)
		)
	}

	private helps(slot: number, view: ActorView) {
		const other = this.friends[slot]
		const there = this.v[slot]
		return there?.on === true && other?.down === 0 && !other.busy && far(view, there) <= AID.radius
	}

	private help(friend: Friend, slot: number, view: ActorView) {
		const other = Array.findFirstIndex(this.friends, (_friend, nth) => this.helps(nth, view))
		friend.helpedBy(this.helps(friend.helper, view) ? friend.helper : Option.getOrElse(other, Function.constant(-1)))
		this.keepBusy(friend.helper)
		if (friend.held >= AID.hold) {
			this.raise(slot, Option.none(), friend.helper)
		} else if (friend.down >= AID.wait) {
			this.rise(slot, view)
		}
	}

	private rise(slot: number, view: ActorView) {
		this.raise(slot, this.refuge(slot, view))
	}

	private keep(tape: Tape) {
		this.absences.keep(tape)
		this.sky.fog = tape.num(this.sky.fog)
		this.sky.hour = tape.num(this.sky.hour)
		this.sky.rain = tape.num(this.sky.rain)
		this.sky.wind = tape.num(this.sky.wind)
		const mannerIndex = tape.num(
			pipe(
				Manner.literals,
				Array.findFirstIndex(one => one === this.m.manner),
				Option.getOrElse(Function.constant(0))
			)
		)
		this.m.manner = Manner.literals[mannerIndex] ?? 'fight'
		for (const friend of this.friends) friend.keep(tape)
		for (const plan of this.plan) plan.keep(tape)
		for (const half of RULES) tape.num(half)
	}

	save(page: Float64Array, sleeping: readonly number[] = []) {
		this.m.save(page, sleeping)
		const tape = new Tape(page, {loads: false})
		tape.seek(this.m.size)
		this.keep(tape)
	}

	load(page: Float64Array) {
		if (page.length !== this.size || !currentRules(page)) return false
		this.m.load(page)
		const tape = new Tape(page, {loads: true})
		tape.seek(this.m.size)
		this.keep(tape)
		this.read()
		return true
	}
}
