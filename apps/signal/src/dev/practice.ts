// Isolated local session for the Dev map and benchmark runs.
// Preserves admin settings and never sends anything to the lobby.
import {Array, Function, Match, MutableRef, Number, Option, Predicate, pipe} from 'effect'

import {ARENA_PLACES} from './arena.ts'
import type {DevArena} from './arena.ts'
import {Bench} from './bench.ts'
import type {BenchMode, PictureCost, Result} from './bench.ts'
import {Mate} from './mates.ts'
import type {Doing} from './mates.ts'

import type {Standing} from '#hands/subject.ts'
import type {AdminAction} from '#lobby/contract.ts'
import type {ChipBatch} from '#render/chip-clock.ts'
import {staged, stagedRain} from '#render/hour.ts'
import {gustOf} from '#render/storm.ts'
import {ENEMY_KINDS} from '#rules/body.ts'
import type {KindName} from '#rules/body.ts'
import {City} from '#rules/city.ts'
import type {SimEvent} from '#rules/events.ts'
import {isTold, readFrame, writeFrame} from '#rules/frame.ts'
import type {WireEvent} from '#rules/frame.ts'
import {AID, Game} from '#rules/game.ts'
import type {Encounter, Land, SpawnPoint} from '#rules/land.ts'
import {forRange, lerp, smaller} from '#rules/math.ts'
import type {Manner} from '#rules/mind.ts'
import {Vec} from '#rules/vector.ts'
import {ACTORS, ENEMIES, FRIENDS, HZ, makeInputs} from '#rules/wire.ts'
import type {ActorInput} from '#rules/wire.ts'
import type {FriendsSession} from '#stage/play.ts'
import {playerOf} from '#stage/player.ts'

// Maximum 120 Hz steps caught up in one rendered frame (covers 30-120 FPS real-time without spiraling).
const MAX_SUBSTEPS = 4
const MATES = 7

// The real land without its encounters, used only for Lisbon benchmark runs.
class Ground extends City {
	override readonly encounters: readonly Encounter[] = []
	override readonly rain = stagedRain
	override readonly wind = gustOf
}

export class Practice implements FriendsSession {
	readonly away = new Float64Array(FRIENDS)
	game: Game
	results: readonly Result[] = []
	doing: typeof Doing.Type = 'fight'
	ink = false
	private readonly inputs = makeInputs()
	private readonly land: Land
	private readonly lobby: FriendsSession
	private mates: readonly Mate[]
	private readonly before = Array.makeBy(ACTORS, () => new Vec())
	private readonly previousLife = new Float64Array(ACTORS)
	private readonly colour: number
	private bench = Option.none<Bench>()
	private stops = Function.constVoid
	private queued = Array.empty<SimEvent>()
	private last = 0
	private owed = 0
	private lastSubsteps = 0

	constructor(
		land: Land,
		lobby: FriendsSession,
		from: {
			readonly colour: number
			readonly manner: typeof Manner.Type
			readonly seconds: number
			readonly undying: boolean
		}
	) {
		this.lobby = lobby
		this.land = land
		this.colour = from.colour
		this.game = this.worldAt(land.start.hero, from.seconds)
		this.game.m.manner = from.manner
		this.outlive({on: from.undying})
		this.mates = this.others()
	}

	static forArena(
		arena: DevArena,
		lobby: FriendsSession,
		from: {
			readonly colour: number
			readonly manner: typeof Manner.Type
			readonly seconds: number
			readonly undying: boolean
		}
	) {
		return new Practice(arena, lobby, from)
	}

	static forLisbonBench(
		bytes: ArrayBuffer,
		lobby: FriendsSession,
		from: {
			readonly colour: number
			readonly manner: typeof Manner.Type
			readonly seconds: number
			readonly undying: boolean
		}
	) {
		return new Practice(new Ground(bytes), lobby, from)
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

	get foes() {
		return pipe(
			Array.range(FRIENDS, Number.decrement(ACTORS)),
			Array.filter(slot => this.game.m.on[slot] === 1),
			Array.flatMap(slot => Option.toArray(this.game.m.fighter(slot)))
		)
	}

	readonly admin = Function.constTrue

	adminAction(action: AdminAction) {
		Match.valueTags(action, {
			Clear: () => this.clear(),
			Heal: () => this.healAll(),
			NoDeath: input => this.outlive({on: input.on}),
			Spawn: input => this.enter(input.kind),
			Stance: input => this.hold(input.manner),
			Teleport: input => this.visit(input.metres)
		})
	}

	foeCount() {
		return this.foes.length
	}

	manner() {
		return this.game.m.manner
	}

	undying() {
		return Option.exists(this.me, me => me.least > 0)
	}

	hold(manner: typeof Manner.Type) {
		this.game.m.manner = manner
	}

	enter(name: typeof KindName.Type) {
		this.game.spawnAhead(0, name)
	}

	clear() {
		for (const foe of this.foes) this.game.leave(foe.slot)
	}

	outlive(options: {readonly on: boolean}) {
		Option.map(this.me, me => {
			me.keepAlive(options.on ? 1 : -Infinity)
		})
	}

	healAll() {
		Option.map(this.me, me => {
			if (me.dead) this.go({x: me.place.x, y: me.place.y, yaw: me.yaw, z: me.place.z})
			me.spend(me.hp - me.full)
		})
		for (const foe of this.foes) if (!foe.dead) foe.spend(foe.hp - foe.full)
	}

	visit(metres: number) {
		if (this.land instanceof City) {
			this.go(this.land.road.line.spot(metres))
			return
		}
		const target = ARENA_PLACES[Number.round(metres, 0)] ?? ARENA_PLACES[0]
		if (Predicate.isNotUndefined(target)) this.go(target.spot)
	}

	private gather(count: number) {
		forRange(1, Number.increment(MATES), slot => {
			if (slot > count) this.game.free(slot)
			else this.game.join(slot, this.beside(slot))
		})
	}

	private beside(slot: number) {
		return Option.flatMap(this.me, me =>
			this.game.place({x: me.place.x, y: me.place.y, yaw: me.yaw, z: me.place.z}, slot, {max: 8, min: 1.8})
		)
	}

	private go(at: SpawnPoint) {
		const undying = this.undying()
		this.put(
			0,
			Option.orElse(this.game.place(at, 0, {max: 8, min: 0}), () => Option.some(at))
		)
		this.outlive({on: undying})
		forRange(1, Number.increment(MATES), slot => {
			if (this.game.m.on[slot] === 1) this.put(slot, this.beside(slot))
		})
		for (const foe of this.foes) this.put(foe.slot, this.game.placeAhead(foe.slot, 0, foe.k))
	}

	private put(slot: number, at: Option.Option<SpawnPoint>) {
		this.game.m.raise(slot, 100, at, slot < FRIENDS ? AID.immune : 0)
		this.game.friends[slot]?.stand()
		this.game.read()
		const view = this.game.v[slot]
		if (Predicate.isNotUndefined(view)) this.before[slot]?.put(view.x, view.y, view.z)
	}

	// ------ Benchmark

	measure(options: {
		readonly ends: (results: readonly Result[]) => void
		readonly fence: () => number
		readonly isReady: (metres: number) => boolean
		readonly mode: BenchMode
		readonly prepare: (metres: number) => void
	}) {
		const restore = this.keep()
		const isCity = this.land instanceof City
		const currentMetres = {value: 0}
		this.renew(this.land.start.hero, 0)
		this.gather(MATES)
		this.outlive({on: true})
		this.results = []
		this.bench = Option.some(
			new Bench({
				ends: results => {
					restore()
					this.results = results
					options.ends(results)
				},
				fence: options.fence,
				isReady: () => options.isReady(currentMetres.value),
				map: isCity ? 'lisbon' : 'arena',
				mode: options.mode,
				prepare: options.prepare,
				refill: () => {
					forRange(this.foes.length, ENEMIES, nth => {
						this.enter((ENEMY_KINDS[nth % ENEMY_KINDS.length] ?? ENEMY_KINDS[0]).name)
					})
				},
				stage: stage => {
					currentMetres.value = stage.metres
					this.doing = stage.doing
					this.ink = stage.ink
					MutableRef.set(staged, Option.some({fog: stage.fog, hour: stage.night, rain: stage.rain, wind: 0.5}))
					if (isCity) {
						this.visit(stage.metres)
					} else {
						const idx = Math.abs(Number.round(stage.metres, 0)) % ARENA_PLACES.length
						this.visit(idx)
					}
				}
			})
		)
		this.stops = restore
	}

	stop() {
		if (this.measuring) this.stops()
	}

	// Hardware GPU timestamps resolved for the current benchmark stop.
	chip(batch: ChipBatch) {
		Option.map(this.bench, bench => {
			bench.chip(batch)
		})
	}

	spent(cost: PictureCost) {
		Option.map(this.bench, bench => {
			bench.picture(this.last, cost)
		})
	}

	forget() {
		this.results = []
	}

	get measuring() {
		return Option.isSome(this.bench)
	}

	get share() {
		return Option.map(this.bench, bench => bench.share)
	}

	get gaze() {
		const land = this.land
		return Option.map(this.bench, bench => {
			if (land instanceof City) {
				const metres = Option.match(this.me, {
					onNone: Function.constant(0),
					onSome: me => land.road.line.metres(me.place.x, me.place.z)
				})
				return land.road.line.spot(metres).yaw + bench.sway
			}
			return bench.sway
		})
	}

	private renew(at: SpawnPoint, seconds: number) {
		this.game = this.worldAt(at, seconds)
		this.mates = this.others()
		this.owed = 0
		this.ink = false
		this.queued = Array.empty<SimEvent>()
	}

	private keep() {
		const at = Option.match(this.me, {
			onNone: () => this.land.start.hero,
			onSome: me => ({x: me.place.x, y: me.place.y, yaw: me.yaw, z: me.place.z})
		})
		const seconds = this.game.m.tick / HZ
		const wasSky = staged.current
		const was = {
			doing: this.doing,
			foes: Array.map(this.foes, foe => foe.kind.name),
			manner: this.manner(),
			undying: this.undying()
		}
		return () => {
			this.bench = Option.none()
			this.renew(at, seconds)
			this.go(at)
			for (const name of was.foes) this.enter(name)
			this.doing = was.doing
			this.hold(was.manner)
			this.outlive({on: was.undying})
			MutableRef.set(staged, wasSky)
		}
	}

	// ------ FriendsSession

	dry() {
		this.lobby.dry()
	}

	events() {
		const told = Array.empty<WireEvent>()
		if (Array.isReadonlyArrayEmpty(this.queued)) return told
		readFrame(writeFrame(this.game, Array.takeRight(this.queued, 64), Option.none()), [], event => {
			told[told.length] = event
		})
		this.queued = Array.empty<SimEvent>()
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

	readonly rename = Function.constVoid

	rest(options: {readonly on: boolean}) {
		this.lobby.rest(options)
	}

	soundStats(window: {readonly ends: boolean}) {
		return this.lobby.soundStats(window)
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

	private shown(slot: number) {
		const view = this.game.v[slot]
		const was = this.before[slot]
		if (Predicate.isUndefined(view) || Predicate.isUndefined(was)) return new Vec()
		return new Vec().put(lerp(was.x, view.x, this.owed), lerp(was.y, view.y, this.owed), lerp(was.z, view.z, this.owed))
	}

	readonly waitReason = Function.constant('local')

	substeps() {
		return {replays: 0, substeps: this.lastSubsteps}
	}

	tick(nowMs: number, readInput: (tick: number) => ActorInput) {
		this.owed += (smaller(nowMs - this.last, 50) * HZ) / 1000
		this.last = nowMs
		this.lastSubsteps = 0
		if (this.owed > Number.increment(MAX_SUBSTEPS)) this.owed = MAX_SUBSTEPS + (this.owed % 1)
		while (this.owed >= 1 && this.lastSubsteps < MAX_SUBSTEPS) {
			this.owed -= 1
			this.lastSubsteps += 1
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
		Array.forEach(this.game.v, (view, slot) => {
			this.previousLife[slot] = view.on ? view.returned : -Infinity
			this.before[slot]?.put(view.x, view.y, view.z)
		})
		this.game.step(
			this.inputs,
			Option.some(event => {
				if (isTold(event)) this.queued[this.queued.length] = event
			})
		)
		for (const foe of this.foes) if (foe.ink >= 1) this.game.leave(foe.slot)
		Array.forEach(this.game.v, (view, slot) => {
			if (this.previousLife[slot] !== view.returned) this.before[slot]?.put(view.x, view.y, view.z)
		})
	}
}
