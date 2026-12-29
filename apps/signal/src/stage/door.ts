// Persistent Gateway-admin controller: attaches the hand-drawn Admin Dev tab to Sheet,
// manages the collision shapes overlay, isolated Dev map, and Quick / Full benchmark runs
// without disconnecting or resetting world state when closing the sheet.
import {Array, Effect, Function, MutableRef, Option, Predicate, Record, Tuple, pipe} from 'effect'

import type {FriendsSession} from './play.ts'

import type {DevArena} from '#dev/arena.ts'
import type {BenchMode, Result} from '#dev/bench.ts'
import type {DevTab} from '#dev/pages.ts'
import type {BenchmarkGround, Practice} from '#dev/practice.ts'
import type {Shapes} from '#dev/shapes.ts'
import type {Scenery} from '#hands/city-view.ts'
import type {Edges} from '#hands/glass.ts'
import {AdminAction} from '#lobby/contract.ts'
import type {AdminSheetHost} from '#menu/sheet.ts'
import type {ChipBatch} from '#render/chip-clock.ts'
import type {Engine, RenderStateOptions} from '#render/engine.ts'
import {hourOf, staged} from '#render/hour.ts'
import {ENEMY_KINDS} from '#rules/body.ts'
import type {KindName} from '#rules/body.ts'
import type {Manner} from '#rules/mind.ts'
import type {StretchLoader} from '#stretch/loader.ts'

// Milliseconds the friends' server has to seat him again after leaving Dev map.
const PATIENCE = 4000
const DEV_ARENA_KEY = 'dev-arena'

type AdminUi = {readonly dev: DevTab; readonly shapes: Shapes}
export type IsolatedRoom = {readonly arena: Option.Option<DevArena>; readonly practice: Practice}
type Sky = {fog: number; hour: number; rain: number; wind: number}
export type DoorContext = {
	readonly bytes: ArrayBuffer
	readonly engine: Engine
	readonly loader: StretchLoader
	readonly measured: (results: readonly Result[]) => void
	readonly run: (effect: Effect.Effect<void>) => void
	readonly seconds: () => number
	readonly setScenery: (scenery: Option.Option<Scenery>) => void
	readonly sheet: AdminSheetHost
}

export class Door {
	readonly length = 5.5
	private readonly friends: MutableRef.MutableRef<Option.Option<FriendsSession>>
	private ui = Option.none<AdminUi>()
	private loadingUi = false
	private room = Option.none<IsolatedRoom>()
	private left = Option.none<number>()
	private switching = false
	private readonly generation = MutableRef.make(0)
	private sky = Option.none<Sky>()
	private showShapes = false
	private results: readonly Result[] = []
	private replay = Option.none<BenchmarkGround>()
	private lastManner: typeof Manner.Type = 'fight'
	private lastUndying = false
	private context = Option.none<DoorContext>()

	constructor(friends: MutableRef.MutableRef<Option.Option<FriendsSession>>) {
		this.friends = friends
	}

	bind(context: DoorContext) {
		this.context = Option.some(context)
	}

	get line() {
		return Option.match(this.room, {
			onNone: () => this.friends.current,
			onSome: room => Option.some<FriendsSession>(room.practice)
		})
	}

	get inDevMap() {
		return Option.exists(this.room, room => Option.isSome(room.arena))
	}

	private get activeSession() {
		return Option.getOrUndefined(this.line)
	}

	private get currentSky() {
		return Option.getOrElse(this.sky, () => {
			const now = hourOf(Option.match(this.context, {onNone: Function.constant(0), onSome: ctx => ctx.seconds()}))
			const created: Sky = {fog: 0, hour: now.night < 0.1 ? 0 : now.night, rain: now.rain, wind: 0.5}
			this.sky = Option.some(created)
			return created
		})
	}

	private currentSnapshot() {
		if (Predicate.isNotUndefined(this.activeSession)) {
			this.lastManner = this.activeSession.manner()
			this.lastUndying = this.activeSession.undying()
		}
		const standing = this.activeSession?.standing() ?? []
		return {
			benchProgress: Option.flatMap(this.room, room => room.practice.share),
			devMap: this.inDevMap,
			foeCount: this.activeSession?.foeCount() ?? 0,
			foeCounts: pipe(
				ENEMY_KINDS,
				Array.map(kind =>
					Tuple.make(
						kind.name,
						Array.countBy(standing, one => one.body.kind.foe && one.body.kind.name === kind.name)
					)
				),
				Record.fromEntries
			),
			fog: this.currentSky.fog,
			hour: this.currentSky.hour,
			manner: this.lastManner,
			rain: this.currentSky.rain,
			results: this.results,
			shapes: this.showShapes,
			undying: this.lastUndying
		}
	}

	private mountAdminUi() {
		const ctx = Option.getOrUndefined(this.context)
		if (Option.isSome(this.ui) || this.loadingUi || Predicate.isUndefined(ctx)) return
		this.loadingUi = true
		const applySky = () => {
			MutableRef.set(
				staged,
				Option.some({
					fog: this.currentSky.fog,
					hour: this.currentSky.hour,
					rain: this.currentSky.rain,
					wind: this.currentSky.wind
				})
			)
		}
		ctx.run(
			Effect.gen({self: this}, function* () {
				const [pagesMod, shapesMod] = yield* Effect.all(
					[Effect.promise(() => import('#dev/pages.ts')), Effect.promise(() => import('#dev/shapes.ts'))],
					{concurrency: 'unbounded'}
				)
				if (!Option.exists(this.friends.current, session => session.admin())) {
					this.loadingUi = false
					return
				}
				const shapes = new shapesMod.Shapes(ctx.loader)
				const dev = new pagesMod.DevTab(this.currentSnapshot(), {
					clearEnemies: () => this.activeSession?.adminAction(AdminAction.cases.Clear.make({})),
					dismissResults: () => {
						this.replay = Option.none()
						this.results = []
						Option.map(this.room, room => {
							room.practice.forget()
						})
					},
					heal: () => this.activeSession?.adminAction(AdminAction.cases.Heal.make({})),
					runBenchmark: mode => {
						this.startBenchmark(mode)
					},
					setFog: value => {
						this.currentSky.fog = value
						applySky()
					},
					setHour: value => {
						this.currentSky.hour = value
						applySky()
					},
					setNoDeath: on => {
						this.lastUndying = on
						this.activeSession?.adminAction(AdminAction.cases.NoDeath.make({on}))
					},
					setRain: value => {
						this.currentSky.rain = value
						applySky()
					},
					setStance: manner => {
						this.lastManner = manner
						this.activeSession?.adminAction(AdminAction.cases.Stance.make({manner}))
					},
					spawnEnemy: (kind: typeof KindName.Type) =>
						this.activeSession?.adminAction(AdminAction.cases.Spawn.make({kind})),
					stopBenchmark: () => {
						this.stopBenchmark()
					},
					teleport: metres => this.activeSession?.adminAction(AdminAction.cases.Teleport.make({metres})),
					toggleDevMap: () => {
						this.toggleDevMap()
					},
					toggleShapes: () => {
						this.showShapes = !this.showShapes
						if (!this.showShapes) shapes.clear()
					}
				})
				ctx.sheet.attach(dev)
				this.ui = Option.some({dev, shapes})
				this.loadingUi = false
			}).pipe(
				Effect.ignoreCause({log: 'Warn', message: 'Admin Dev tab failed to load'}),
				Effect.ensuring(
					Effect.sync(() => {
						this.loadingUi = false
					})
				)
			)
		)
	}

	roomSeed(friends: FriendsSession, seconds: number) {
		const me = Option.getOrUndefined(Array.findFirst(friends.standing(), one => one.nth === 0))
		return {colour: me?.colour ?? 0, manner: this.lastManner, seconds, undying: this.lastUndying}
	}

	openRoom(friends: FriendsSession, room: IsolatedRoom) {
		friends.rest({on: true})
		this.left = Option.none()
		this.room = Option.some(room)
	}

	toggleDevMap() {
		const ctx = Option.getOrUndefined(this.context)
		if (this.switching || Predicate.isUndefined(ctx)) return
		if (this.inDevMap) {
			this.exitIsolatedRoom()
			return
		}
		this.switching = true
		ctx.run(
			Effect.gen({self: this}, function* () {
				const [arenaMod, practiceMod] = yield* Effect.all(
					[Effect.promise(() => import('#dev/arena.ts')), Effect.promise(() => import('#dev/practice.ts'))],
					{concurrency: 'unbounded'}
				)
				const friends = Option.getOrUndefined(this.friends.current)
				if (Predicate.isUndefined(friends) || !friends.admin()) return
				yield* ctx.engine.country
				if (Option.isSome(this.left)) this.shutRoom()
				const arena = arenaMod.createDevArena()
				ctx.loader.clear()
				ctx.engine.add(DEV_ARENA_KEY, arenaMod.devArenaStretch(arena))
				ctx.setScenery(Option.some(arena))
				const practice = practiceMod.Practice.forArena(arena, friends, this.roomSeed(friends, ctx.seconds()))
				this.openRoom(friends, {arena: Option.some(arena), practice})
			}).pipe(
				Effect.ignoreCause({log: 'Warn', message: 'Dev map failed to open'}),
				Effect.ensuring(
					Effect.sync(() => {
						this.switching = false
					})
				)
			)
		)
	}

	startBenchmark(mode: BenchMode) {
		const ctx = Option.getOrUndefined(this.context)
		if (this.switching || Predicate.isUndefined(ctx)) return
		if (Option.isSome(this.left)) this.shutRoom()
		this.results = []
		ctx.sheet.measuring()
		const existing = Option.getOrUndefined(this.room)
		if (Predicate.isNotUndefined(existing)) {
			existing.practice.measure({
				ends: results => {
					this.results = results
					ctx.measured(results)
					ctx.sheet.showDev()
				},
				fence: () => ctx.engine.fence(),
				isReady: metres => (this.inDevMap ? true : ctx.loader.ready(metres)),
				mode,
				prepare: Function.constVoid
			})
			return
		}
		const replay = this.replay
		this.replay = Option.none()
		const start: number = this.generation.current
		ctx.run(
			Effect.gen({self: this}, function* () {
				const practiceMod = yield* Effect.promise(() => import('#dev/practice.ts'))
				const friends = Option.getOrUndefined(this.friends.current)
				if (this.generation.current !== start || Predicate.isUndefined(friends) || !friends.admin()) return
				// Repeat from the results paper without decoding the same collision map.
				// A new Game resets its moving ground to tick zero; never reuse a fighter.
				const ground = Option.getOrElse(replay, () => new practiceMod.BenchmarkGround(ctx.bytes))
				const practice = new practiceMod.Practice(ground, friends, this.roomSeed(friends, ctx.seconds()))
				this.openRoom(friends, {arena: Option.none(), practice})
				practice.measure({
					ends: results => {
						this.results = results
						this.replay = Option.some(ground)
						ctx.measured(results)
						this.exitIsolatedRoom()
						ctx.sheet.showDev()
					},
					fence: () => ctx.engine.fence(),
					isReady: metres => ctx.loader.ready(metres),
					mode,
					prepare: metres => {
						ctx.run(ctx.loader.prepare(metres))
					}
				})
			}).pipe(
				Effect.ignoreCause({log: 'Warn', message: 'Benchmark failed to start'}),
				Effect.ensuring(
					Effect.sync(() => {
						if (this.generation.current !== start) return
						if (Option.isNone(this.room)) ctx.sheet.showDev()
					})
				)
			)
		)
	}

	stopBenchmark() {
		MutableRef.increment(this.generation)
		Option.map(this.room, room => {
			if (Option.isNone(room.arena)) this.exitIsolatedRoom()
			else room.practice.stop()
		})
		Option.map(this.context, ctx => ctx.sheet.showDev())
	}

	private exitIsolatedRoom() {
		if (Option.isSome(this.left) || Option.isNone(this.room)) return
		this.left = Option.some(performance.now())
		Option.map(this.context, ctx => {
			ctx.loader.forgetPrepared()
		})
		Option.map(this.room, room => {
			room.practice.stop()
		})
		Option.map(this.friends.current, friends => {
			friends.rest({on: false})
		})
	}

	watch() {
		const isAdmin = Option.exists(this.friends.current, session => session.admin())
		if (isAdmin && Option.isNone(this.ui)) {
			this.mountAdminUi()
		} else if (!isAdmin && Option.isSome(this.ui)) {
			this.teardownUi()
		}
		Option.map(this.ui, ui => {
			ui.dev.update(this.currentSnapshot())
		})
		Option.map(Option.all([this.left, this.friends.current]), pair => {
			if (pair[1].lost() && !pair[1].full() && performance.now() - pair[0] < PATIENCE) return
			this.shutRoom()
		})
	}

	private shutRoom() {
		if (this.inDevMap) {
			Option.map(this.context, ctx => {
				ctx.engine.drop(DEV_ARENA_KEY)
				ctx.setScenery(Option.none())
			})
		}
		this.room = Option.none()
		this.left = Option.none()
	}

	private teardownUi() {
		this.replay = Option.none()
		MutableRef.increment(this.generation)
		Option.map(this.context, ctx => {
			ctx.sheet.detach()
		})
		Option.map(this.ui, ui => {
			ui.shapes.remove()
		})
		this.ui = Option.none()
		this.showShapes = false
		staged.current = Option.none()
	}

	readonly closed = Effect.sync(() => {
		this.close()
	})

	private close() {
		this.teardownUi()
		if (Option.isNone(this.room)) return
		this.shutRoom()
		Option.map(this.friends.current, friends => {
			friends.rest({on: false})
		})
	}

	get gaze() {
		return Option.flatMap(this.room, room => room.practice.gaze)
	}

	get mode() {
		return Option.match(this.room, {
			onNone: Function.constant('friends'),
			onSome: room => (room.practice.measuring ? 'benchmark' : 'dev')
		})
	}

	// Hardware GPU timestamps resolved during a benchmark run.
	chip(batch: ChipBatch) {
		Option.map(this.room, room => {
			room.practice.chip(batch)
		})
	}

	get benchmark() {
		return Option.getOrUndefined(this.room)?.practice.benchmark
	}

	get look() {
		return (
			Option.exists(this.room, room => room.practice.ink) ? {flip: true, red: 1, style: 0} : {}
		) satisfies RenderStateOptions
	}

	shapes(edges: Edges, view: Float32Array<ArrayBuffer>) {
		if (!this.showShapes) return
		const ui = Option.getOrUndefined(this.ui)
		const session = Option.getOrUndefined(this.line)
		if (Predicate.isUndefined(ui) || Predicate.isUndefined(session)) return
		ui.shapes.draw(
			session,
			Option.flatMap(this.room, room => room.arena),
			edges,
			view
		)
	}
}
