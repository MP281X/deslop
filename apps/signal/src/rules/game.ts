// The world a server and its phones share: the fight on its land, and how friends help each other up.
import {Array, Filter, Function, Number, Option, Order, Predicate, Result, pipe} from 'effect'

import {ActorView} from './actor.ts'
import {HEARD} from './alarm.ts'
import type {Berth} from './carriage.ts'
import {Citadel} from './citadel.ts'
import {Absences, isBoss, leaderOf} from './encounter.ts'
import type {Arena, BossHalf, Encounter} from './encounter.ts'
import {Errand} from './errand.ts'
import {SimEvent} from './events.ts'
import type {EventName} from './events.ts'
import {exactAtan2, exactCos, exactHypot, exactSin} from './exact.ts'
import {homesOf, steep, STEEP} from './homes.ts'
import {CONTENT, HERO_KIND, enemyAt, motionOf, numberOfEnemy} from './kinds.ts'
import type {EnemyName} from './kinds.ts'
import {BODY_RADIUS} from './land.ts'
import type {Land, SpawnPoint} from './land.ts'
import {FIRST_POST, Many} from './many.ts'
import {MOOR} from './march.ts'
import {clamp, f64, forRange, isFiniteNumber, smaller} from './math.ts'
import type {Flat, Spot} from './math.ts'
import {Manner} from './mind.ts'
import {SETTLEMENTS} from './settlements.ts'
import {SEEN} from './sight.ts'
import {Way} from './solid.ts'
import type {Solid} from './solid.ts'
import {Tape} from './tape.ts'
import {visible} from './terrain.ts'
import {Vec} from './vector.ts'
import {CLEAR} from './weather.ts'
import {ACTORS, COLOURS, FRIENDS, HZ, Word} from './wire.ts'
import type {ActorInput} from './wire.ts'

// Shared timing, dashes, ground recovery, falls, wipes and hook landings must match on the phone and server.
// Store each half exactly, even in a Float64 tape.
const RULES = [0x51_c3_7e_2d, 0x77_ac_39_34] as const

// Horizontal metres from a shrine altar centre at which a living hero clears it.
const ALTAR_REACH = 2.3
// Vertical tolerance in metres around the shrine bed for standing on or beside the plinth.
const ALTAR_HEIGHT = 1.8

// Pieces of the search for a newcomer's place in each step: ready some twenty seconds after the last one came.
const PIECES = 4
// Metres nobody comes back within of an enemy.
const APART = 15
// Outside both the landmark array and the packed country keys.
const DEV = -1
const NEARBY = {max: 8, min: 0} as const
// What is told as a blow begins, even one that ends in the same step.
const SWINGS: readonly EventName[] = ['cut', 'charge', 'heavy']
const POSTS: readonly number[] = Array.range(FRIENDS, Number.decrement(ACTORS))
const ROUND = Array.makeBy(12, nth => (nth % 2 === 0 ? 1 : -1) * Math.ceil(nth / 2) * (Math.PI / 6))

// A friend this near for this many ticks lifts who lies there, with all his life; nothing touches him then for
// a moment. Nobody comes: he gets up by himself, some way off. Nobody stands within `party` metres of him, or of whoever
// lies that near: they all get up at once and meet their enemies anew.
export const AID = {hold: 180, immune: 240, max: 25, min: 15, party: 55, radius: 1.5, wait: 600, wipe: 90} as const

export function currentRules(page: Float64Array) {
	const [layout, rules] = page.subarray(-2)
	return layout === RULES[0] && rules === RULES[1] + CONTENT
}

type Try = readonly [at: SpawnPoint, reach: Parameters<Game['place']>[2]]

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

	hinder() {
		this.busy = true
	}

	// Who stands is watched for where it was last calm.
	rest(view: SpawnPoint) {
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
		tape.keep(this, 'colour', 'helper', 'held', 'down')
		const calm = {...this.calm}
		tape.keep(calm, 'x', 'y', 'yaw', 'z')
		this.calm = calm
	}
}

// So near its ground that it may come for him.
function isInReach(at: Flat, fight: Encounter, margin = 0) {
	return exactHypot(fight.at.x - at.x, fight.at.z - at.z) < fight.radius + leaderOf(fight).leash + margin
}

// Ticks since the last of them fell, 0 while one stands.
function downFor(party: readonly {readonly friend: Friend}[]) {
	return Array.reduce(party, Infinity, (least, one) => smaller(least, one.friend.down))
}

// Neither on its ground nor, once it has left that, where it is now.
function isAlone(foe: ActorView, fight: Encounter, players: readonly ActorView[]) {
	return !isBoss(fight) && !Array.some(players, one => far(one, fight.at) < 55 || far(one, foe) < 55)
}

// Nearest safe ground ~15 m away when reconnecting into an active fight, without resetting to world origin.
function safer(at: SpawnPoint, calm: SpawnPoint) {
	return [
		[at, {...AID, peaceful: true}],
		[at, {max: 35, min: APART, safe: true}],
		[calm, {...NEARBY, safe: true}],
		[at, {max: 20, min: 0}]
	] satisfies readonly Try[]
}

export class Game {
	readonly fort: Citadel
	byFort = false
	// Somebody came or left: phones have to know before they replay the next step.
	changed = false
	readonly friends: readonly Friend[]
	readonly land: Land
	readonly m: Many
	readonly size: number
	readonly sky = {...CLEAR}
	readonly v: readonly ActorView[] = Array.makeBy(ACTORS, () => new ActorView())
	readonly absences = new Absences()
	private emit: Option.Option<(event: SimEvent) => void> = Option.none()
	// Where the next newcomer begins.
	private arrival = Option.none<Errand<Option.Option<SpawnPoint>>>()
	private sealed: readonly number[] = []
	private readonly way = new Way()

	constructor(land: Land) {
		// Replays share geometry, never mutable weather with the live simulation.
		this.fort = new Citadel(land)
		const moving = this.fort.carriage
		this.land = {
			...land,
			exposure: (x, z, y) => land.exposure(x, z, y) * this.sky.wind,
			floor: (x, z, y) => moving.floor(x, z, y),
			fort: Option.some(this.fort),
			near: (x, z, r) => moving.near(x, z, r),
			rain: () => this.sky.rain,
			roof: (x, z, y) => moving.roof(x, z, y)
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
		return this.m.grounds[slot] !== DEV && enemyAt(f64(this.m.kinds, slot)).role !== 'boss'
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
		this.join(slot, spot, {ground: DEV, kind, nth: 0})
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
		const nearest = Array.reduce(POSTS, {far: SEEN, slot: -1}, (best, slot) => {
			const foe = this.v[slot]
			if (foe?.on !== true || foe.dead || enemyAt(f64(this.m.kinds, slot)).name !== name) return best
			const away = far(from, foe)
			return away < best.far ? {far: away, slot} : best
		})
		if (nearest.slot < 0) return
		if (half === 'first') {
			const foe = this.v[nearest.slot]
			if (Predicate.isNotUndefined(foe)) this.bringBack(nearest.slot, foe)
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
	private open(at: Spot, skip: number, limit = STEEP) {
		if (!isFiniteNumber(at.y) || this.land.water(at.x, at.z) > at.y || steep(this.land, at, limit)) return false
		const walls = this.wallsAt(at, Number.increment(BODY_RADIUS), 2.05)
		return !this.isBarred(walls, at, BODY_RADIUS) && !this.isTaken(at, skip)
	}

	// What stands round a place between his feet and so far over them.
	private wallsAt(at: Spot, around: number, tall: number) {
		return Array.filter(
			this.land.near(at.x, at.z, around),
			solid => solid.top(at.x, at.z) > at.y + 0.01 && solid.y0 <= at.y + tall
		)
	}

	private isBarred(walls: readonly Solid[], at: Spot, margin: number) {
		return Array.some(
			walls,
			solid =>
				solid.beside(at.x, at.z, margin) &&
				(solid.away(at.x, at.z, this.way).d < margin ||
					solid.gap(at.x, Number.increment(at.y), at.z, this.way).d < margin)
		)
	}

	private isTaken(at: Spot, skip: number) {
		const spacing = skip < FRIENDS && this.m.on[skip] !== 1 ? 2.2 : 1.1
		return Array.some(
			this.v,
			(view, slot) => slot !== skip && view.on && exactHypot(at.x - view.x, at.z - view.z) < spacing
		)
	}

	// The first free place on ever wider rings round a point, and what it has to be.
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
					this.open(spot, slot, reach.mountain === true ? 1.03 : STEEP) &&
					(reach.accepts?.(spot) ?? true)
			)
		})
	}

	private first(slot: number, tries: readonly Try[]) {
		return Array.findFirst(tries, one => this.place(one[0], slot, one[1]))
	}

	cleared(key: number) {
		return Array.contains(this.sealed, key)
	}

	seals() {
		return this.sealed
	}

	// Shared progression is authoritative, never rolled back with predicted inputs.
	syncSeals(keys: readonly number[]) {
		this.sealed = Array.dedupe(keys)
	}

	private clearSeal(key: number) {
		if (!this.cleared(key)) this.sealed = [...this.sealed, key]
	}

	// A guard does not come back to a cleared trial. A boss does in time: its key only marks the map.
	private isOver(fight: Encounter) {
		return !isBoss(fight) && this.cleared(fight.key)
	}

	// A trial is over once somebody alive has reached the altar, some of them also when the guard has fallen. A boss is
	// beaten once it falls.
	private checkDefeats() {
		for (const slot of POSTS) this.sealDefeat(slot)
		for (const one of this.here) {
			if (!one.view.dead) this.touchAltar(one.view)
		}
	}

	private sealDefeat(slot: number) {
		const foe = this.v[slot]
		const fight = foe?.on === true && foe.dead ? this.m.ground(slot) : undefined
		if (
			Predicate.isNotUndefined(fight) &&
			(isBoss(fight) ||
				pipe(
					fight.site,
					Option.flatMap(site => SETTLEMENTS[site.kind].trial),
					Option.exists(trial => trial.byBlade)
				))
		) {
			this.clearSeal(fight.key)
		}
	}

	private touchAltar(at: ActorView) {
		Option.getOrUndefined(this.land.country)?.nearby(at.x, at.z, ALTAR_REACH, site => {
			if (
				this.cleared(site.key) ||
				!Option.exists(SETTLEMENTS[site.kind].trial, trial => Math.abs(at.y - site.y - trial.altar) <= ALTAR_HEIGHT)
			) {
				return
			}
			this.clearSeal(site.key)
			for (const slot of POSTS) if (this.v[slot]?.on === true && this.m.grounds[slot] === site.key) this.leave(slot)
		})
	}

	travel(slot: number, key: number) {
		if (!this.cleared(key) || this.v[slot]?.dead === true) return false
		const site = Option.getOrUndefined(this.land.country)?.site(key)
		if (Predicate.isUndefined(site) || Option.isNone(SETTLEMENTS[site.kind].trial)) return false
		return this.arriveFacing(slot, {...site, yaw: exactAtan2(site.at.x - site.x, site.at.z - site.z)}, {shrine: true})
	}

	meet(slot: number, target: number) {
		const at = this.v[target]
		if (at?.on !== true) return false
		// With enemies in sight he comes up behind his friend, and sees whom they are up against.
		const yaw = this.hasEnemyNear(at, SEEN) ? at.yaw + Math.PI : at.yaw
		return this.arriveFacing(slot, {x: at.x, y: at.y, yaw, z: at.z}, {shrine: false})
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
			this.friends[slot]?.stand()
			this.friends[slot]?.rest(spot)
			this.dye(slot)
			this.changed = true
			return true
		})
	}

	// Only a genuinely new seat draws a location. Replays receive the exact pose.
	arrive(slot: number, random: number) {
		if (this.byFort && Option.isSome(this.land.country)) {
			this.fort.pose(this.m.tick)
			const deck: Flat = this.fort.deck.at
			const yaw = exactAtan2(deck.x - MOOR.x, deck.z - MOOR.z)
			const x = deck.x + exactSin(yaw) * 55
			const z = deck.z + exactCos(yaw) * 55
			if (
				this.join(
					slot,
					this.place({x, y: Number.increment(this.land.ground(x, z)), yaw: yaw + Math.PI, z}, slot, {
						max: 18,
						min: 0,
						safe: true
					})
				)
			) {
				return true
			}
		}
		const ahead = pipe(
			this.arrival,
			Option.flatMap(errand => errand.value),
			Option.filter(spot => this.welcomes(spot))
		)
		this.arrival = Option.none()
		const start = Option.orElse(ahead, () => Option.flatMap(this.search(random), errand => errand.value))
		// Only the Lagoon has a fixed threshold. Never silently relocate a
		// Highland arrival to the cove when its surveyed approach is busy.
		return this.join(
			slot,
			Option.orElse(start, () => this.threshold(slot))
		)
	}
	private welcomes(spot: SpawnPoint) {
		return (
			this.isPeaceful(spot) && this.open(spot, -1) && Array.isReadonlyArrayEmpty(this.land.near(spot.x, spot.z, 1.8))
		)
	}
	private search(random: number) {
		return Option.map(this.land.country, country => new Errand(country.start(random, spot => this.welcomes(spot))))
	}
	// Finds a place for the next newcomer, a piece at a time: all at once would hold up those who play.
	private expect() {
		if (Option.isNone(this.arrival)) this.arrival = this.search(this.m.tick)
		Option.map(this.arrival, errand => {
			forRange(0, PIECES, () => {
				errand.step()
			})
		})
	}
	// Where all begin, away from an enemy who strayed there. In a land without grounds one waits there.
	private threshold(slot: number) {
		const start = this.land.start.hero
		const peaceful = Array.isReadonlyArrayNonEmpty(this.land.encounters)
		return this.first(slot, [
			[start, {max: 12, min: 0, peaceful}],
			// A crowded cove can exhaust the near shore before every friend has a seat.
			...(this.isPeaceful(start) ? [[start, {max: 20, min: 0, peaceful}] satisfies Try] : []),
			[start, {max: 12, min: 0}],
			[start, {max: 20, min: 0}]
		])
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
		this.hide(slot)
		this.changed = true
	}

	// He will not come back: his colour is free.
	free(slot: number) {
		this.leave(slot)
		const friend = this.friends[slot]
		if (Predicate.isNotUndefined(friend)) friend.colour = -1
	}

	// His place was kept. Away for long, only move to nearby safe ground if an enemy is right on top of him.
	resume(slot: number, options: {readonly arrives: boolean}) {
		if (this.m.on[slot] !== 1) {
			this.m.resume(slot)
			Option.map(this.m.fighter(slot), who => {
				if (who.rider.part < 0) return
				this.fort.active = true
				this.fort.pose(this.m.tick)
				who.rider.move(who, this.fort.joints)
			})
		}
		this.read()
		this.changed = true
		const view = this.v[slot]
		if (!options.arrives || view?.on !== true || view.dead || !this.hasEnemyNear(view)) return
		this.m.raise(slot, view.hp, this.first(slot, safer(view, this.friends[slot]?.calm ?? view)), AID.immune)
		this.read()
	}

	// Returning after a seat expired: restore his last world spot (or nearest safe ground 15 m away if enemies sit on it).
	rejoin(
		slot: number,
		saved: {
			readonly at: SpawnPoint
			readonly calm: SpawnPoint
			readonly colour: number
			readonly ride: Option.Option<Berth>
		}
	) {
		if (this.m.on[slot] === 1) return true
		const at = Option.match(saved.ride, {
			onNone: () => saved.at,
			onSome: ride => {
				this.fort.active = true
				this.fort.pose(this.m.tick)
				const p = this.fort.joints[ride.part]?.point(new Vec(), ride.local.x, ride.local.y, ride.local.z)
				return Predicate.isUndefined(p) ? saved.at : {x: p.x, y: p.y, yaw: saved.at.yaw, z: p.z}
			}
		})
		if (
			!this.join(
				slot,
				Option.orElse(this.returnSpot(slot, {at, calm: saved.calm}), () => this.threshold(slot))
			)
		) {
			return false
		}
		const friend = this.friends[slot]
		if (Predicate.isNotUndefined(friend)) {
			friend.calm = saved.calm
			if (
				saved.colour >= 0 &&
				!Array.some(this.friends, (other, nth) => nth !== slot && other.colour === saved.colour)
			) {
				friend.colour = saved.colour
			}
		}
		return true
	}

	private returnSpot(slot: number, saved: {readonly at: SpawnPoint; readonly calm: SpawnPoint}) {
		if (this.hasEnemyNear(saved.at)) return this.first(slot, safer(saved.at, saved.calm))
		if (this.open(saved.at, slot)) return Option.some(saved.at)
		return this.first(slot, [
			[saved.at, NEARBY],
			[saved.at, {max: 20, min: 0}]
		])
	}

	private hasEnemyNear(at: Flat, reach = APART) {
		return Array.some(
			this.v,
			(foe, slot) => slot >= FRIENDS && foe.on && !foe.dead && exactHypot(foe.x - at.x, foe.z - at.z) < reach
		)
	}

	// No enemy there, nor one that would come.
	private isPeaceful(at: Flat) {
		const near = {fight: false}
		this.fightsNear(at, fight => {
			if (!this.isOver(fight) && isInReach(at, fight, 2)) near.fight = true
		})
		return !near.fight && !this.hasEnemyNear(at)
	}

	// Where the boss he fell to is met again.
	private approach(view: ActorView) {
		const near = {arena: Option.none<Arena>()}
		this.fightsNear(view, fight => {
			if (Option.isSome(fight.arena) && isInReach(view, fight)) near.arena = fight.arena
		})
		return Option.map(near.arena, arena => [arena.approach, {...NEARBY, peaceful: true}] satisfies Try)
	}

	// Before the arena he fell in, else some way off, else where he was last left in peace, else where all begin.
	private refuge(slot: number, view: ActorView) {
		const calm = this.friends[slot]?.calm ?? this.land.start.hero
		return this.first(slot, [
			...Option.toArray(this.approach(view)),
			[view, {...AID, peaceful: true}],
			[calm, {...NEARBY, peaceful: true}],
			// Tiled patrols can cover both the old 25 m refuge ring and
			// the last calm point. Search beyond the leash before leaving
			// the district; never send a highland wipe back to the Lagoon.
			...(Option.isSome(this.land.country)
				? [[view, {max: 65, min: AID.max, peaceful: true}] satisfies Try, ...safer(view, calm)]
				: [[this.land.start.hero, NEARBY] satisfies Try])
		])
	}

	// The first colour nobody here wears, then one kept for somebody away.
	private dye(slot: number) {
		const friend = this.friends[slot]
		if (Predicate.isUndefined(friend)) return
		friend.colour = Array.min(
			Array.range(0, Number.decrement(FRIENDS)),
			Order.mapInput(Number.Order, (colour: number) =>
				Number.sumAll(
					Array.map(this.friends, (other, nth) => {
						if (other === friend || other.colour < 0 || other.colour % COLOURS !== colour % COLOURS) return 0
						return (this.m.on[nth] === 1 ? FRIENDS * 2 : 2) + (other.colour === colour ? 1 : 0)
					})
				)
			)
		)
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
		this.expect()
		this.checkDefeats()
		const players = Array.filterMap(this.here, one => (one.view.dead ? Result.failVoid : Result.succeed(one.view)))
		for (const slot of POSTS) this.dismiss(slot, players)
		for (const player of players) {
			this.fightsNear(player, fight => {
				if (this.isWaking(fight, player) && this.isHome(fight, players)) this.muster(fight, players)
			})
		}
		for (const fight of this.m.tick % 12 === 0 ? this.alarmed() : []) {
			if (this.isHome(fight, players)) this.muster(fight, players)
		}
	}

	// Those who hear a horn, however far off the friends are.
	private alarmed() {
		return Array.flatMap(Option.toArray(this.land.country), country =>
			Array.flatMap(this.m.alarms.ringing(this.m.tick), at => country.patrols(at, HEARD))
		)
	}

	private fightsNear(at: Flat, see: (fight: Encounter) => void) {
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
		if ((!this.m.isRoused(slot) && isAlone(foe, fight, players)) || this.isGone(slot, foe, fight, players)) {
			this.leave(slot)
		} else if (isBoss(fight) && foe.dead) {
			this.absences.put(fight.key, this.m.tick + leaderOf(fight).away * HZ)
		}
	}

	// Whether a fallen one has dissolved and may go, or a living one cannot find its way back to its ground and nobody is
	// near enough to see it go.
	private isGone(slot: number, foe: ActorView, fight: Encounter, players: readonly ActorView[]) {
		if (!foe.dead) return far(foe, fight.at) > fight.radius + 4 && !this.isSeen(foe)
		if (!Option.exists(this.m.fighter(slot), body => body.ink >= 1)) return false
		return (
			isBoss(fight) ||
			this.cleared(fight.key) ||
			!(Array.some(players, one => far(one, fight.at) < 22) || this.isSeen(foe, fight.radius + 2))
		)
	}

	private isWaking(fight: Encounter, player: ActorView) {
		return far(player, fight.at) < fight.wakes && Math.abs(player.y - fight.at.y) < fight.height && this.isDue(fight)
	}

	// Whether they are where they live and nobody is so near as to see them appear.
	private isHome(fight: Encounter, players: readonly ActorView[]) {
		return (
			!this.isOver(fight) &&
			!this.absences.has(fight.key, this.m.tick) &&
			!Array.some(POSTS, slot => this.v[slot]?.on === true && this.m.grounds[slot] === fight.key) &&
			!Array.some(players, one => far(one, fight.at) < fight.clear)
		)
	}

	private muster(fight: Encounter, players: readonly ActorView[]) {
		function isOutOfReach(at: SpawnPoint) {
			return !Array.some(players, one => exactHypot(at.x - one.x, at.z - one.z) < 2.5)
		}
		Array.forEach(homesOf(this.land, fight, this.m.tick / HZ), (home, nth) => {
			this.claimSlot(slot => {
				const isFree = isOutOfReach(home) && !this.isTaken(home, slot)
				this.join(slot, isFree ? Option.some(home) : this.place(home, slot, {...NEARBY, accepts: isOutOfReach}), {
					ground: fight.key,
					kind: numberOfEnemy(fight.population[nth] ?? fight.population[0]),
					nth
				})
			})
		})
	}

	private homeOf(fight: Encounter, nth: number) {
		return homesOf(this.land, fight, this.m.tick / HZ)[nth] ?? fight.at
	}

	private settle(slot: number, fight: Encounter) {
		const at = this.isTaken(fight.at, slot) ? this.place(fight.at, slot, NEARBY) : Option.some(fight.at)
		this.join(slot, at, {ground: fight.key, kind: numberOfEnemy(fight.population[0]), nth: 0})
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

	// One whom nobody can see any more gives up his place: more live in the country than can be about at once. A boss
	// somebody has wounded keeps his.
	private unwatched() {
		return Array.findFirst(POSTS, slot => {
			const foe = this.v[slot]
			if (Predicate.isUndefined(foe) || this.m.grounds[slot] === DEV || this.isSeen(foe)) return false
			return foe.dead || foe.hp >= foe.full || enemyAt(f64(this.m.kinds, slot)).role !== 'boss'
		})
	}

	private isSeen(foe: ActorView, from = SEEN) {
		return Array.some(this.v, (who, nth) => nth < FRIENDS && who.on && far(who, foe) < from)
	}

	private hear(event: SimEvent) {
		if (event.n === 'hit' || (event.n === 'block' && event.harm > 0)) this.friends[event.target]?.hinder()
		if (Array.contains(SWINGS, event.n)) this.friends[event.source]?.hinder()
		this.tell(event)
	}

	private tell(event: SimEvent) {
		Option.map(this.emit, emit => {
			emit(event)
		})
	}

	step(inputs: readonly ActorInput[], emit: Option.Option<(event: SimEvent) => void> = Option.none()) {
		this.emit = emit
		for (const friend of this.friends) friend.busy = false
		const before: number = this.m.events.head
		Array.forEach(inputs, (input, slot) => {
			if (this.m.on[slot] !== 1) return
			if (
				input.word === clamp(input.word, Word.Cut, Word.Heavy) ||
				input.word === Word.Hook ||
				input.word === Word.Bite
			) {
				this.friends[slot]?.hinder()
			}
			this.m.hear(slot, input)
		})
		this.walk(Number.increment(this.m.tick))
		this.m.scout()
		this.m.step()
		forRange(before, this.m.events.head, nth => {
			const event = this.m.events.list[nth % this.m.events.list.length]
			if (Predicate.isNotUndefined(event)) this.hear(event)
		})
		this.read()
		this.assist()
		this.emit = Option.none()
	}

	private raise(slot: number, at: Option.Option<SpawnPoint>, by = -1) {
		const view = this.v[slot] ?? new ActorView()
		this.m.raise(slot, view.full, at, slot < FRIENDS ? AID.immune : 0)
		this.read()
		this.friends[slot]?.stand()
		const event = new SimEvent('raise')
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
		if (motionOf(HERO_KIND, view.move).busy) friend.hinder()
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
		else this.help(one, {stands: down === 0})
	}

	private startOver(party: Game['here']) {
		const fallen = Array.map(party, one => ({x: one.view.x, y: one.view.y, z: one.view.z}))
		// Their enemies first: one that strayed would still stand where they are to get up.
		for (const slot of POSTS) {
			const foe = this.v[slot]
			if (foe?.on === true && this.fought(slot, foe, fallen)) this.restart(slot, foe)
		}
		for (const one of party) this.raise(one.slot, this.refuge(one.slot, one.view))
	}

	private restart(slot: number, foe: ActorView) {
		const rehearsal = !foe.dead && Option.exists(this.m.fighter(slot), fighter => fighter.rehearsing)
		this.bringBack(slot, foe)
		if (rehearsal) Option.map(this.m.fighter(slot), fighter => fighter.rehearse())
	}

	// Close to where one of them lies, or a boss on whose ground he does.
	private fought(slot: number, foe: ActorView, fallen: readonly Spot[]) {
		const fight = this.m.ground(slot)
		return Array.some(
			fallen,
			spot => far(spot, foe) < 12 || (Predicate.isNotUndefined(fight) && isBoss(fight) && isInReach(spot, fight))
		)
	}

	// On its own ground: where it is raised is where it keeps to.
	private bringBack(slot: number, foe: ActorView) {
		const fight = this.m.ground(slot)
		// A wipe does not bring back the boss or shrine guardian they had beaten.
		if (foe.dead && (enemyAt(f64(this.m.kinds, slot)).role === 'boss' || this.cleared(this.m.grounds[slot] ?? DEV))) {
			return
		}
		const home: SpawnPoint = Predicate.isUndefined(fight) ? foe : this.homeOf(fight, f64(this.m.ranks, slot))
		this.raise(slot, this.isTaken(home, slot) ? this.place(home, slot, NEARBY) : Option.some(home))
	}

	private helps(slot: number, view: ActorView) {
		const other = this.friends[slot]
		const there = this.v[slot]
		return there?.on === true && other?.down === 0 && !other.busy && far(view, there) <= AID.radius
	}

	// Who still stands lifts him, else he gets up by himself in time.
	private help(one: Game['here'][number], others: {readonly stands: boolean}) {
		const friend: Friend = one.friend
		if (others.stands) {
			const other = Array.findFirstIndex(this.friends, (_friend, nth) => this.helps(nth, one.view))
			friend.helpedBy(
				this.helps(friend.helper, one.view) ? friend.helper : Option.getOrElse(other, Function.constant(-1))
			)
			this.friends[friend.helper]?.hinder()
		}
		if (others.stands && friend.held >= AID.hold) this.raise(one.slot, Option.none(), friend.helper)
		else if (friend.down >= AID.wait) this.raise(one.slot, this.refuge(one.slot, one.view))
	}

	private walk(tick: number) {
		this.fort.active =
			Option.isSome(this.land.country) &&
			Array.some(this.v, (view, i) => i < FRIENDS && view.on && Citadel.near(view, 470))
		if (this.fort.active) this.fort.pose(tick)
	}
	private keep(tape: Tape) {
		this.fort.keep(tape)
		tape.keep(this, 'absences')
		tape.keep(this.sky, 'fog', 'hour', 'rain', 'wind')
		const manner = Array.takeWhile(Manner.literals, one => one !== this.m.manner).length
		this.m.manner = Manner.literals[tape.num(manner)] ?? 'fight'
		for (const friend of this.friends) friend.keep(tape)
		tape.num(RULES[0])
		tape.num(RULES[1] + CONTENT)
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
		this.walk(this.m.tick)
		return true
	}
}
