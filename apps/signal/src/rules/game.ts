// The world a server and its phones share: the fight on its land, and how friends help each other up.
import {Array, Function, MutableHashSet, Number, Option, Predicate, Result, String, pipe} from 'effect'

import {ActorView} from './actor.ts'
import {SimEvent} from './events.ts'
import {exactAtan2, exactCos, exactHypot, exactSin} from './exact.ts'
import {NAMES, enemyAt, moveOf, numberOfEnemy} from './kinds.ts'
import type {EnemyName} from './kinds.ts'
import {BODY_RADIUS} from './land.ts'
import type {Encounter, Land, SpawnPoint} from './land.ts'
import {FIRST_POST, Many} from './many.ts'
import {clamp, forRange, isFiniteNumber, larger, smaller, u32} from './math.ts'
import {Manner} from './mind.ts'
import {Way} from './solid.ts'
import {Tape} from './tape.ts'
import {visible} from './terrain.ts'
import {Vec} from './vector.ts'
import type {Site} from './watershed.ts'
import {CLEAR} from './weather.ts'
import {ACTORS, COLOURS, ENEMIES, FRIENDS, HZ, Word} from './wire.ts'
import type {ActorInput} from './wire.ts'

// Shared timing, dashes, ground recovery, falls and hook landings must match on the phone and server.
// Store each half exactly, even in a Float64 tape.
const RULES = [0x6f_6a_76_94, 0x62_7b_51_ec] as const

// Flat +/-13 m court half-extent (leaving margin inside the 14 m terrace) and minimum major-district garrison.
const COURT = 12.6
// The minimum garrison belongs to one court, not to the world pool.
const DISTRICT_MIN = 8

// Horizontal metres from a shrine altar centre at which a living hero clears it.
const ALTAR_REACH = 2.3
// Vertical tolerance in metres around the shrine bed for standing on or beside the plinth.
const ALTAR_HEIGHT = 1.8

// Metres from an enemy at which it is news to a friend.
const CALM = 9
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
// Ticks a defeated boss stays away once nobody sees him lie there.
const GONE = 180 * HZ
const POSTS: readonly number[] = Array.range(FRIENDS, Number.decrement(ACTORS))
const ROUND = Array.makeBy(12, nth => (nth % 2 === 0 ? 1 : -1) * Math.ceil(nth / 2) * (Math.PI / 6))

// A friend this near for this many ticks lifts who lies there, with all his life; nothing touches him then for
// a moment. Nobody comes: he gets up by himself, some way off. All down: all get up where it was last calm.
export const AID = {hold: 180, immune: 240, max: 25, min: 15, radius: 1.5, wait: 600, wipe: 240} as const

export function gamePage(page: Float64Array) {
	return page.subarray(-2)[0] === RULES[0]
}

export function currentRules(page: Float64Array) {
	return gamePage(page) && page[Number.decrement(page.length)] === RULES[1]
}

type Spot = {readonly x: number; readonly y: number; readonly z: number}

function far(a: Spot, b: Spot) {
	return exactHypot(a.x - b.x, a.y - b.y, a.z - b.z)
}

// Whoever keeps this ground would come for him there.
function reaches(fight: Encounter, at: {readonly x: number; readonly z: number}) {
	const kind = enemyAt(fight.kind)
	return exactHypot(fight.at.x - at.x, fight.at.z - at.z) < fight.radius + kind.leash + kind.wakes
}

// How a friend is off, beside what his body does.
export class Friend {
	// He does something that keeps him from helping.
	busy = false
	newcomer = true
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
		this.newcomer = true
		this.calm = spot
	}

	wear(colour: number) {
		this.colour = colour
	}

	met() {
		this.newcomer = false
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
		this.newcomer = tape.flag({on: this.newcomer})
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
	// Ticks for which nobody has been standing.
	private allDown = 0
	// The tick at which the boss comes back.
	private returns = 0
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
	spawnAhead(sourceSlot: number, name: typeof EnemyName.Type) {
		const kind = numberOfEnemy(name)
		const size = enemyAt(kind).build.k
		// A Dev foe has no patrol ground. Never evict another one or a landmark boss.
		const slot = pipe(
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
		if (slot < 0) return
		const spot = this.placeAhead(slot, sourceSlot, size)
		if (Option.isNone(spot)) return
		if (this.m.on[slot] === 1) this.leave(slot)
		this.join(slot, spot, {ground: DEV, kind})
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
		const most = (this.land.slick(x, z, y) ? 0.65 : limit) * 0.6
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
		if (key < 2 || MutableHashSet.has(this.sealSet, key)) return false
		MutableHashSet.add(this.sealSet, key)
		this.sealList[this.sealList.length] = key
		return true
	}

	private checkShrines() {
		const country = Option.getOrUndefined(this.land.country)
		if (Predicate.isUndefined(country)) return
		for (const slot of POSTS) {
			const foe = this.v[slot]
			if (foe?.on === true && foe.dead) {
				const key = this.m.grounds[slot] ?? -1
				if (key >= 2 && !this.cleared(key) && country.site(key)?.kind === 'shrine') this.clearSeal(key)
			}
		}
		for (const one of this.here) {
			if (!one.view.dead) {
				country.nearby(one.view.x, one.view.z, ALTAR_REACH, site => {
					if (site.kind === 'shrine' && !this.cleared(site.key) && Math.abs(one.view.y - site.y) <= ALTAR_HEIGHT) {
						this.clearSeal(site.key)
						for (const slot of this.keepers(site.key)) this.leave(slot)
					}
				})
			}
		}
	}

	travel(slot: number, key: number) {
		if (!this.cleared(key) || this.v[slot]?.dead === true) return false
		const site = Option.getOrUndefined(this.land.country)?.site(key)
		if (site?.kind !== 'shrine') return false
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
			friend.met()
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
		Option.getOrUndefined(this.land.country)?.watch(at.x, at.z, (fight, key) => {
			if (!this.cleared(key) && reaches(fight, at)) near.fight = true
		})
		return !near.fight && !this.hasEnemyNear(at) && !Array.some(this.land.encounters, fight => reaches(fight, at))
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

	// Some way off, else where he was last left in peace, else where all begin.
	private refuge(slot: number, view: ActorView) {
		const calm = this.friends[slot]?.calm ?? this.land.start.hero
		return pipe(
			this.place(view, slot, {...AID, peaceful: true}),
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
		const players = Array.filter(this.here, one => !one.view.dead)
		this.wild(players)
		Array.forEach(this.land.encounters, (fight, ground) => {
			const near = Array.filter(
				players,
				one =>
					(!fight.sand || Math.abs(one.view.y - fight.at.y) < 1.4) &&
					exactHypot(one.view.x - fight.at.x, one.view.z - fight.at.z) < fight.radius + 2
			)
			const fresh = ground === 0 && Array.some(near, one => one.friend.newcomer)
			const here = Array.isReadonlyArrayNonEmpty(near)
			for (const slot of this.keepers(ground)) this.relieve(slot, fight, {fresh, here})
			const keepers = this.keepers(ground)
			// A friend may have drawn the first guard right out of the square.
			// Never move him out of their fight to meet a newcomer. There is only ever one of a boss.
			const second =
				fresh &&
				fight.stays &&
				keepers.length === 1 &&
				Array.every(keepers, slot => Option.exists(this.living(slot), guard => far(guard, fight.at) > 14))
			const absent = !fight.stays && this.isAbsent(keepers)
			if (here && !absent && (Array.isArrayEmpty(keepers) || second)) this.post(fight, ground)
		})
	}

	private wild(players: Game['here']) {
		const country = Option.getOrUndefined(this.land.country)
		if (Predicate.isUndefined(country)) return
		this.checkShrines()
		if (this.m.tick % 12 !== 0) return
		Array.forEach(POSTS, slot => {
			if (this.v[slot]?.on !== true || (this.m.grounds[slot] ?? 0) < 2) return
			const fight = this.m.ground(slot)
			if (Predicate.isUndefined(fight) || !Array.some(players, one => far(one.view, fight.at) < 55)) this.leave(slot)
			else this.relieve(slot, fight, {fresh: false, here: Array.some(players, one => far(one.view, fight.at) < 22)})
		})
		for (const player of players) {
			country.watch(player.view.x, player.view.z, (fight, key) => {
				if (this.cleared(key) || !Array.isArrayEmpty(this.keepers(key))) return
				const site = country.site(key)
				if (Predicate.isNotUndefined(site) && site.kind !== 'shrine') {
					// Muster before the approach comes into aggro range. Even a
					// direct landing inside the court has open sentry positions.
					if (far(player.view, fight.at) < fight.radius + 8) this.postDistrict(fight, site, players)
				} else if (
					far(player.view, fight.at) < fight.radius + 2 &&
					!Array.some(players, nearby => far(nearby.view, fight.at) < 8)
				) {
					this.post(fight, key)
				}
			})
		}
	}
	private isAbsent(keepers: readonly number[]) {
		if (Array.some(keepers, slot => this.v[slot]?.dead === true)) this.returns = this.m.tick + GONE
		return this.m.tick < this.returns
	}

	private keepers(ground: number) {
		return Array.filter(POSTS, slot => this.v[slot]?.on === true && this.m.grounds[slot] === ground)
	}

	private living(slot: number) {
		return Option.filter(Option.fromUndefinedOr(this.v[slot]), view => view.on && !view.dead)
	}

	// Away goes who is lost, and who has fallen once nobody is there to see it, or somebody new comes.
	private relieve(slot: number, fight: Encounter, arrival: {readonly fresh: boolean; readonly here: boolean}) {
		const foe = this.v[slot]
		if (Predicate.isUndefined(foe)) return
		if (!foe.dead) {
			if (this.isLost(foe, fight)) this.leave(slot)
			return
		}
		const seen =
			arrival.here || Array.some(this.v, (who, n) => n < FRIENDS && who.on && far(who, foe) < fight.radius + 2)
		const cleared = this.cleared(this.m.grounds[slot] ?? -1)
		if (
			(arrival.fresh || !seen || !fight.stays || cleared) &&
			Option.exists(this.m.fighter(slot), body => body.ink >= 1)
		) {
			this.leave(slot)
		}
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
	private districtSpots(site: Site, home: SpawnPoint, count: number, players: Game['here'], skip = ACTORS) {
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
			!Array.some(players, one => exactHypot(home.x - one.view.x, home.z - one.view.z) < 8)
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
					!Array.some(players, one => exactHypot(x - one.view.x, z - one.view.z) < pass.playerGap)
				) {
					spots[spots.length] = {x, y, yaw: exactAtan2(x - site.x, z - site.z), z}
				}
			}
		}
		return spots
	}

	private postDistrict(fight: Encounter, site: Site, players: Game['here']) {
		const count = DISTRICT_MIN + Math.floor(site.seed * 3)
		const step = site.seed < 0.5 ? 1 : 3
		Array.forEach(this.districtSpots(site, fight.at, count, players), (spot, index) => {
			this.claimSlot(slot => {
				this.join(slot, Option.some(spot), {ground: site.key, kind: (fight.kind + index * step) % 4})
			})
		})
	}

	private post(fight: Encounter, ground: number) {
		this.claimSlot(slot => {
			const d = fight.sand || (ground >= 2 && Option.isSome(this.land.country)) ? 0 : 2.5
			const spot = {...fight.at, x: fight.at.x + exactSin(fight.at.yaw) * d, z: fight.at.z + exactCos(fight.at.yaw) * d}
			const at = this.isTaken(spot.x, spot.z, slot) ? this.place(spot, slot, NEARBY) : Option.some(spot)
			this.join(slot, at, {ground, kind: fight.kind})
		})
	}

	// One whom nobody can see any more gives up his place: there are more grounds than places.
	private unwatched() {
		return Array.findFirst(POSTS, slot => {
			const foe = this.v[slot]
			return (
				Predicate.isNotUndefined(foe) &&
				this.m.grounds[slot] !== DEV &&
				!Array.some(this.v, (who, nth) => nth < FRIENDS && who.on && far(who, foe) < UNSEEN)
			)
		})
	}

	// It cannot find its way back to its ground, and nobody is near enough to see it go.
	private isLost(foe: ActorView, fight: Encounter) {
		return (
			far(foe, fight.at) > fight.radius + 4 &&
			!Array.some(this.v, (who, nth) => nth < FRIENDS && who.on && far(who, foe) < UNSEEN)
		)
	}

	private groundOf(slot: number) {
		return slot < FRIENDS ? undefined : this.m.ground(slot)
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
		if (Array.some(this.v, (other, slot) => slot >= FRIENDS && other.on && !other.dead && far(other, view) < CALM)) {
			friend.met()
		}
		if (!friend.busy && this.isPeaceful(view)) friend.rest(view)
	}

	private get here() {
		return Array.filterMap(this.friends, (friend, slot) => {
			const view = this.v[slot]
			return view?.on === true ? Result.succeed({friend, slot, view}) : Result.failVoid
		})
	}

	// The last moment a wipe or a lone player's timeout can still be averted.
	untilRise(slot: number) {
		const down = this.friends[slot]?.down ?? 0
		if (down === 0) return Infinity
		return smaller(AID.wait - down, this.allDown > 0 ? AID.wipe - this.allDown : Infinity) / HZ
	}

	private assist() {
		const here = this.here
		for (const one of here) this.watch(one.friend, one.view)
		const stands = Array.some(here, one => one.friend.down === 0)
		this.allDown = stands || Array.isReadonlyArrayEmpty(here) ? 0 : Number.increment(this.allDown)
		if (this.allDown >= AID.wipe) {
			this.startOver(here)
			return
		}
		if (!stands) {
			for (const one of here) if (one.friend.down >= AID.wait) this.rise(one.slot, one.view)
			return
		}
		for (const one of here) if (one.friend.down > 0) this.help(one.friend, one.slot, one.view)
	}

	private startOver(here: Game['here']) {
		this.allDown = 0
		const fallen = Array.map(here, one => ({x: one.view.x, y: one.view.y, z: one.view.z}))
		for (const one of here) this.rise(one.slot, one.view)
		const country = Option.getOrUndefined(this.land.country)
		forRange(FRIENDS, ACTORS, slot => {
			const foe = this.v[slot]
			if (foe?.on !== true || !Array.some(fallen, spot => far(spot, foe) < 12)) return
			// On its own ground: where it is raised is where it keeps to.
			const ground = this.groundOf(slot)
			const key = this.m.grounds[slot] ?? -1
			// A wipe does not bring back the boss or shrine guardian they had beaten.
			const beaten = enemyAt(u32(this.m.kinds, slot)).role === 'boss' || this.cleared(key)
			if (foe.dead && beaten && Predicate.isNotUndefined(ground)) return
			const site = key >= 2 ? country?.site(key) : undefined
			const spot = Predicate.isUndefined(ground) ? {x: foe.x, y: foe.y, yaw: foe.yaw, z: foe.z} : ground.at
			const at =
				Predicate.isNotUndefined(site) && site.kind !== 'shrine'
					? Option.orElse(Array.head(this.districtSpots(site, spot, 1, [], slot)), () => this.place(spot, slot, NEARBY))
					: this.place(spot, slot, NEARBY)
			this.raise(slot, at)
		})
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
		this.allDown = tape.num(this.allDown)
		this.returns = tape.num(this.returns)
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
