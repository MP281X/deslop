// Dev mode's own world: the real rules on the real map with nobody else in it. Nothing of it is ever sent.
import {Array, Function, MutableRef, Number, Option, Predicate, Schema, Struct, pipe} from 'effect'

import {Bench} from './bench.ts'
import type {Result} from './bench.ts'
import {Mate} from './mates.ts'
import type {Doing} from './mates.ts'
import {PLACES} from './places.ts'
import type {DevPlace} from './places.ts'

import type {Standing} from '#hands/subject.ts'
import {hand} from '#menu/settings.ts'
import {hourOf, staged} from '#render/hour.ts'
import {ENEMY_KINDS} from '#rules/body.ts'
import type {KindName} from '#rules/body.ts'
import {SimEvent} from '#rules/events.ts'
import {exactCos, exactSin} from '#rules/exact.ts'
import {isTold, readFrame, writeFrame} from '#rules/frame.ts'
import type {WireEvent} from '#rules/frame.ts'
import {AID, Game} from '#rules/game.ts'
import type {Encounter, SpawnPoint} from '#rules/land.ts'
import {clamp, forRange, lerp, smaller} from '#rules/math.ts'
import type {Manner} from '#rules/mind.ts'
import {Vec} from '#rules/vector.ts'
import {ACTORS, COLOURS, ENEMIES, FRIENDS, HZ, makeInputs} from '#rules/wire.ts'
import type {ActorInput} from '#rules/wire.ts'
import {World} from '#rules/world.ts'
import type {FriendsSession} from '#stage/play.ts'
import {playerOf} from '#stage/player.ts'

export const MATES = 7
// How much of its pace is left in the slowest motion.
const SLOWEST = 0.1
// Steps that make one picture.
const PICTURE = 2
export const Level = Schema.Literals(['distance', 'fog', 'hour', 'rain', 'slow', 'wind'])

// The real multi-biome world without its automatic encounters: whoever is spawned hunts everywhere.
class Ground extends World {
	override readonly encounters: readonly Encounter[] = []
}

// Ways to look for room: ahead, then ever further to both sides.
const ROUND = Array.makeBy(12, nth => (nth % 2 === 0 ? 1 : -1) * Math.ceil(nth / 2) * (Math.PI / 6))

export class Practice implements FriendsSession {
	readonly away = new Float64Array(FRIENDS)
	game: Game
	// What the last benchmark found, until it is put away.
	results: readonly Result[] = []
	doing: typeof Doing.Type = 'fight'
	readonly shows = {ink: false, shapes: false, stopped: false}
	levels: Record<typeof Level.Type, number>
	// What each of the others would wear, there or not.
	readonly hues: readonly number[]
	private readonly first: Record<typeof Level.Type, number>
	private readonly inputs = makeInputs()
	private readonly land: World
	private readonly lobby: FriendsSession
	private mates: readonly Mate[]
	private readonly before = Array.makeBy(ACTORS, () => new Vec())
	private readonly colour: number
	private bench = Option.none<Bench>()
	private stops = Function.constVoid
	private events = Array.empty<SimEvent>()
	private last = 0
	private mark: SpawnPoint
	private placeIndex = 0
	// Steps still to be done, and what of one has gone by.
	private owed = 0

	constructor(lobby: FriendsSession, from: {readonly colour: number; readonly seconds: number}) {
		this.lobby = lobby
		this.land = new Ground()
		this.colour = from.colour
		const here = pipe(
			lobby.player(),
			Option.map(one => ({x: one.me.place.x, y: one.me.place.y, yaw: one.me.yaw, z: one.me.place.z})),
			Option.getOrElse(() => this.land.start.hero)
		)
		this.game = this.worldAt(here, from.seconds)
		this.mates = this.others()
		this.mark = here
		this.hues = Array.filter(Array.range(0, Number.decrement(COLOURS)), hue => hue !== from.colour % COLOURS)
		const now = hourOf(from.seconds)
		this.first = {distance: 0.5, fog: 0, hour: now.night < 0.1 ? 0 : now.night, rain: now.rain, slow: 0, wind: 0.5}
		this.levels = {...this.first}
		this.light()
	}

	private worldAt(here: SpawnPoint, seconds: number) {
		const game = new Game(this.land)
		game.m.chronicle.tick = Number.round(seconds * HZ, 0)
		game.join(0, Option.some(here))
		game.friends[0]?.wear(this.colour)
		return game
	}

	private others() {
		return Array.makeBy(Number.increment(MATES), slot => new Mate(this.game, slot))
	}

	get me() {
		return this.game.m.fighter(0)
	}

	get metres() {
		return Option.match(this.me, {onNone: Function.constant(0), onSome: me => Math.hypot(me.place.x, me.place.z)})
	}

	// ------ Enemies

	get foes() {
		return pipe(
			Array.range(FRIENDS, Number.decrement(ACTORS)),
			Array.filter(slot => this.game.m.on[slot] === 1),
			Array.flatMap(slot => Option.toArray(this.game.m.fighter(slot)))
		)
	}

	get manner() {
		return this.game.m.manner
	}

	hold(manner: typeof Manner.Type) {
		this.game.m.manner = manner
	}

	enter(name: typeof KindName.Type) {
		const kind = Array.takeWhile(ENEMY_KINDS, one => one.name !== name).length
		pipe(
			Array.range(FRIENDS, Number.decrement(ACTORS)),
			Array.findFirst(slot => this.game.m.on[slot] !== 1),
			Option.map(slot => this.game.join(slot, this.ahead(slot, ENEMY_KINDS[kind]?.build.k ?? 1), {ground: 0, kind}))
		)
	}

	clear() {
		for (const foe of this.foes) this.game.leave(foe.slot)
	}

	heal() {
		for (const foe of this.foes) if (!foe.dead) foe.spend(foe.hp - foe.full)
	}

	// Metres in front of him, further off for a giant. With a wall or a railing that way it is the next way round that is free.
	private ahead(slot: number, size: number) {
		const far = clamp(size * 4, 4.5, 5.9)
		return Option.flatMap(this.me, me => {
			me.contact.survey()
			const way = pipe(
				ROUND,
				Array.map(by => ({free: me.contact.runway(me.yaw + by, far), yaw: me.yaw + by})),
				Array.reduce({free: 0, yaw: me.yaw}, (best, next) => (next.free > best.free ? next : best))
			)
			return this.game.place(
				{
					x: me.place.x + exactSin(way.yaw) * way.free,
					y: me.place.y,
					yaw: way.yaw + Math.PI,
					z: me.place.z + exactCos(way.yaw) * way.free
				},
				slot,
				{max: 8, min: 0}
			)
		})
	}

	// ------ Friends

	get friends() {
		return Array.countBy(Array.range(1, MATES), slot => this.game.m.on[slot] === 1)
	}

	lead(doing: typeof Doing.Type) {
		this.doing = doing
		if (this.friends === 0) this.gather(1)
	}

	gather(count: number) {
		forRange(1, Number.increment(MATES), slot => {
			if (slot > count) this.game.free(slot)
			else this.game.join(slot, this.beside(slot))
		})
	}

	// They lie there until somebody helps them up.
	fall() {
		for (const one of this.standing()) {
			if (one.nth > 0 && !one.body.kind.foe && !one.body.dead) {
				one.body.spend(one.body.hp)
				one.body.suffer({
					as: Option.none(),
					dir: new Vec().put(-exactSin(one.body.yaw), 0, -exactCos(one.body.yaw)),
					height: 1,
					power: 1,
					share: 1,
					side: 1,
					up: 0,
					wear: 0
				})
			}
		}
	}

	private beside(slot: number) {
		return Option.flatMap(this.me, me =>
			this.game.place({x: me.place.x, y: me.place.y, yaw: me.yaw, z: me.place.z}, slot, {max: 8, min: 1.8})
		)
	}

	// ------ Himself

	get undying() {
		return Option.exists(this.me, me => me.least > 0)
	}

	outlive(options: {readonly on: boolean}) {
		Option.map(this.me, me => {
			me.keepAlive(options.on ? 1 : -Infinity)
		})
	}

	live(share: number) {
		Option.map(this.me, me => {
			if (me.dead) this.go({x: me.place.x, y: me.place.y, yaw: me.yaw, z: me.place.z})
		})
		Option.map(this.me, me => {
			me.spend(me.hp - me.full * share)
		})
	}

	// The blow that opens the ink, on whoever is nearest.
	strike() {
		Option.map(this.me, me => {
			const event = new SimEvent()
			event.n = 'crit'
			event.m = 'heavy'
			event.source = 0
			event.target = this.foes[0]?.slot ?? FRIENDS
			event.tick = this.game.m.tick
			event.along.put(exactCos(me.yaw), 0.3, -exactSin(me.yaw))
			event.at.put(me.place.x + exactSin(me.yaw) * 1.6, me.place.y + 1.2, me.place.z + exactCos(me.yaw) * 1.6)
			this.events[this.events.length] = event
		})
	}

	// ------ Places

	private get here() {
		return Option.match(this.me, {
			onNone: () => this.mark,
			onSome: me => ({x: me.place.x, y: me.place.y, yaw: me.yaw, z: me.place.z})
		})
	}

	remember() {
		this.mark = this.here
	}

	return() {
		this.go(this.mark)
	}

	// Where the next tap leads. The first of all has a button of its own.
	get following() {
		return PLACES[Number.increment(this.placeIndex) % PLACES.length] ?? PLACES[0]
	}

	next() {
		this.placeIndex = Number.increment(this.placeIndex) % PLACES.length
		this.visit(PLACES[this.placeIndex] ?? PLACES[0])
	}

	begin() {
		this.placeIndex = 0
		this.visit(PLACES[0])
	}

	private visit(place: DevPlace) {
		this.go({x: place.x, y: place.y, yaw: place.yaw, z: place.z})
	}

	// With everybody who is there.
	private go(at: SpawnPoint) {
		const undying = this.undying
		this.put(
			0,
			Option.orElse(this.game.place(at, 0, {max: 8, min: 0}), () => Option.some(at))
		)
		this.outlive({on: undying})
		forRange(1, Number.increment(MATES), slot => {
			if (this.game.m.on[slot] === 1) this.put(slot, this.beside(slot))
		})
		for (const foe of this.foes) this.put(foe.slot, this.ahead(foe.slot, foe.k))
	}

	private put(slot: number, at: Option.Option<SpawnPoint>) {
		this.game.m.raise(slot, 100, at, slot < FRIENDS ? AID.immune : 0)
		this.game.friends[slot]?.stand()
		this.game.read()
		const view = this.game.v[slot]
		if (Predicate.isNotUndefined(view)) this.before[slot]?.put(view.x, view.y, view.z)
	}

	// ------ World

	set(level: typeof Level.Type, value: number) {
		this.levels[level] = value
		this.light()
	}

	private light() {
		MutableRef.set(staged, Option.some(Struct.pick(this.levels, ['fog', 'hour', 'rain', 'wind'])))
	}

	flip(name: keyof Practice['shows']) {
		this.shows[name] = !this.shows[name]
	}

	step() {
		this.shows.stopped = true
		this.owed = PICTURE
	}

	// Everything as it was on entering.
	reset() {
		this.clear()
		this.gather(0)
		this.outlive({on: false})
		this.live(1)
		this.hold('fight')
		this.doing = 'fight'
		this.shows.ink = false
		this.shows.shapes = false
		this.shows.stopped = false
		this.levels = {...this.first}
		this.light()
		this.begin()
	}

	// ------ The benchmark

	// From a world just made, so that every run is the same.
	measure(ends: (results: readonly Result[]) => void) {
		const restore = this.keep()
		this.renew(this.land.start.hero, 0)
		this.gather(MATES)
		this.outlive({on: true})
		this.results = []
		this.bench = Option.some(
			new Bench({
				ends: results => {
					restore()
					this.results = results
					ends(results)
				},
				refill: () => {
					forRange(this.foes.length, ENEMIES, nth => {
						this.enter((ENEMY_KINDS[nth % ENEMY_KINDS.length] ?? ENEMY_KINDS[0]).name)
					})
				},
				stage: stage => {
					this.doing = stage.doing
					this.shows.ink = stage.ink
					this.levels = {distance: 0.5, fog: 0, hour: stage.night, rain: stage.rain, slow: 0, wind: 0.5}
					this.light()
					this.placeIndex = pipe(
						PLACES,
						Array.findFirstIndex(p => p.name === stage.place.name),
						Option.getOrElse(Function.constant(0))
					)
					this.visit(stage.place)
				}
			})
		)
		this.stops = restore
	}

	// Before its end, and with nothing found.
	stop() {
		if (this.measuring) this.stops()
	}

	// What the picture just drawn has cost.
	spent(cost: {readonly graphics: number; readonly work: number}) {
		Option.map(this.bench, bench => {
			bench.picture(this.last, cost)
		})
	}

	// Puts what it found away.
	forget() {
		this.results = []
	}

	get measuring() {
		return Option.isSome(this.bench)
	}

	// How far the benchmark is.
	get share() {
		return Option.map(this.bench, bench => bench.share)
	}

	// Where the camera looks while nobody turns it.
	get gaze() {
		const place = PLACES[this.placeIndex] ?? PLACES[0]
		return Option.map(this.bench, bench => place.yaw + bench.sway)
	}

	private renew(at: SpawnPoint, seconds: number) {
		this.game = this.worldAt(at, seconds)
		this.mates = this.others()
		this.owed = 0
		this.events = Array.empty<SimEvent>()
		this.reset()
	}

	// How to put everything back as it is now.
	private keep() {
		const at = this.here
		const seconds = this.game.m.tick / HZ
		const was = {
			...Struct.pick(this.shows, ['ink', 'shapes', 'stopped']),
			doing: this.doing,
			foes: Array.map(this.foes, foe => foe.kind.name),
			friends: this.friends,
			levels: this.levels,
			manner: this.manner,
			undying: this.undying
		}
		return () => {
			this.bench = Option.none()
			this.renew(at, seconds)
			this.go(at)
			this.gather(was.friends)
			for (const name of was.foes) this.enter(name)
			this.doing = was.doing
			this.hold(was.manner)
			this.outlive({on: was.undying})
			this.shows.ink = was.ink
			this.shows.shapes = was.shapes
			this.shows.stopped = was.stopped
			this.levels = was.levels
			this.light()
		}
	}

	// ------ What the picture asks for

	dry() {
		this.lobby.dry()
	}

	frame(...asked: Parameters<FriendsSession['frame']>) {
		const told = Array.empty<WireEvent>()
		readFrame(writeFrame(this.game, Array.takeRight(this.events, 64), Option.none()), [], event => {
			told[told.length] = event
		})
		this.events = Array.empty<SimEvent>()
		this.lobby.hear(told, this.standing(), ...asked)
		return told
	}

	readonly full = Function.constFalse
	readonly lost = Function.constFalse

	hear(...told: Parameters<FriendsSession['hear']>) {
		this.lobby.hear(...told)
	}

	readonly network = Function.constant({delay: 0, jitter: 0, jump: 0, ping: -1, silence: 0, wrong: 0})

	player() {
		return playerOf(this.game, 0)
	}

	// All landmarks are reachable in Dev mode.
	readonly reached = Function.constant(0b1_1111)

	readonly rename = Function.constVoid

	// The lobby's own rest is what counts.
	rest(options: {readonly on: boolean}) {
		this.lobby.rest(options)
	}

	standing() {
		return Array.flatMap(this.game.v, (view, slot) =>
			pipe(
				this.game.m.fighter(slot),
				Option.filter(() => view.on),
				Option.map(
					body =>
						({
							at: this.shown(slot),
							body,
							colour: this.game.friends[slot]?.colour ?? -1,
							down: body.dead,
							ink: body.ink,
							left: view.hp / view.full,
							name: '',
							nth: slot === 0 ? 0 : Number.increment(slot)
						}) satisfies Standing
				),
				Option.toArray
			)
		)
	}

	// Between his last two steps.
	private shown(slot: number) {
		const view = this.game.v[slot]
		const was = this.before[slot]
		if (Predicate.isUndefined(view) || Predicate.isUndefined(was)) return new Vec()
		const share = this.shows.stopped ? 1 : this.owed
		return new Vec().put(lerp(was.x, view.x, share), lerp(was.y, view.y, share), lerp(was.z, view.z, share))
	}

	tick(nowMs: number, readInput: (tick: number) => ActorInput) {
		// Whoever opens the menu has seen enough.
		if (hand.open) this.stop()
		if (!this.shows.stopped) {
			this.owed += (smaller(nowMs - this.last, 50) * HZ * lerp(1, SLOWEST, this.levels.slow)) / 1000
		}
		this.last = nowMs
		while (this.owed >= 1) {
			this.owed -= 1
			this.advance(readInput)
		}
		const at = this.shown(0)
		return Option.some({seconds: (this.game.m.tick + this.owed) / HZ, x: at.x, y: at.y, z: at.z})
	}

	private advance(readInput: (tick: number) => ActorInput) {
		Option.map(this.bench, bench => {
			bench.step()
		})
		this.inputs[0]?.copy(readInput(Number.increment(this.game.m.tick)))
		Option.map(this.me, me => {
			for (const mate of this.mates) {
				const input = this.inputs[mate.slot]
				if (Predicate.isNotUndefined(input) && (mate.slot > 0 || this.measuring)) mate.ask(input, me, this.doing)
			}
		})
		const was = Array.map(this.game.v, view => ({
			on: view.on,
			returned: view.returned,
			x: view.x,
			y: view.y,
			z: view.z
		}))
		this.game.step(
			this.inputs,
			Option.some(event => {
				if (isTold(event)) this.events[this.events.length] = event
			})
		)
		for (const foe of this.foes) if (foe.ink >= 1) this.game.leave(foe.slot)
		// Who was put somewhere else never glides there.
		Array.forEach(this.game.v, (view, slot) => {
			const old = was[slot]
			const from = old?.on === true && old.returned === view.returned ? old : view
			this.before[slot]?.put(from.x, from.y, from.z)
		})
	}
}
