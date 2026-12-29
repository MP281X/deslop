// Persistent Gateway-admin controller: attaches the hand-drawn Admin Dev tab to Sheet,
// manages the collision shapes overlay, isolated Dev map, and Quick / Full benchmark runs
// without disconnecting or resetting world state when closing the sheet.
import {Array, Effect, Function, MutableRef, Option, Predicate, Record, Tuple, pipe} from 'effect'

import type {HttpClient} from 'effect/http'

import type {FriendsSession} from './play.ts'

import type {ArenaPlace, DevArena} from '#dev/arena.ts'
import type {BenchMode, Result} from '#dev/bench.ts'
import type {DevTab} from '#dev/pages.ts'
import type {BenchmarkGround, Practice} from '#dev/practice.ts'
import type {Shapes} from '#dev/shapes.ts'
import type {Scenery} from '#hands/city-view.ts'
import type {Edges} from '#hands/glass.ts'
import {AdminAction} from '#lobby/contract.ts'
import type {AdminSheetHost} from '#menu/sheet.ts'
import type {ChipBatch} from '#render/chip-clock.ts'
import type {Engine, Landmark, RenderStateOptions} from '#render/engine.ts'
import {hourOf, staged} from '#render/hour.ts'
import {ENEMY_KINDS} from '#rules/body.ts'
import type {KindName} from '#rules/body.ts'
import type {Manner} from '#rules/mind.ts'
import type {StretchLoader} from '#stretch/loader.ts'

// Milliseconds the friends' server has to seat him again after leaving Dev map.
const PATIENCE = 4000
const DEV_ARENA_KEY = 'dev-arena'

type AdminUi = {readonly dev: DevTab; readonly shapes: Shapes}
export type IsolatedRoom = {
	readonly arena: Option.Option<readonly ArenaPlace[]>
	readonly collision: Option.Option<Pick<DevArena, 'solids'>>
	readonly lagoon: Option.Option<Landmark>
	readonly practice: Practice
}
type Sky = {fog: number; hour: number; rain: number; wind: number}
export type DoorContext = {
	readonly bytes: ArrayBuffer
	readonly engine: Engine
	readonly face: (yaw: number) => void
	readonly loader: StretchLoader
	readonly measured: (results: readonly Result[]) => void
	readonly run: (effect: Effect.Effect<void, never, HttpClient.HttpClient>) => void
	readonly seconds: () => number
	readonly setScenery: (scenery: Option.Option<Scenery>, framing: {readonly shoulder: boolean}) => void
	readonly sheet: AdminSheetHost
}

export class Door {
	private readonly friends: MutableRef.MutableRef<Option.Option<FriendsSession>>
	private ui = Option.none<AdminUi>()
	private loadingUi = false
	private room = Option.none<IsolatedRoom>()
	private left = Option.none<number>()
	private switching = false
	private loadingLagoon = false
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

	get practiceLand() {
		return Option.map(this.room, room => room.practice.land)
	}

	get lagoon() {
		return Option.flatMap(this.room, room => room.lagoon)
	}

	get admin() {
		if (Option.isNone(this.context)) return
		return Option.getOrUndefined(Option.filter(this.friends.current, session => session.admin()))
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
			ink: Option.exists(this.room, room => room.practice.ink),
			lagoon: Option.isSome(this.lagoon),
			loading: this.loadingLagoon,
			manner: this.lastManner,
			places: Option.flatMap(this.room, room => room.arena),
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
				if (Predicate.isUndefined(this.admin)) {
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
					teleport: metres => {
						this.activeSession?.adminAction(AdminAction.cases.Teleport.make({metres}))
						if (Option.isSome(this.lagoon)) {
							pipe(
								this.room,
								Option.flatMap(room => room.arena),
								Option.flatMap(stops => Array.get(stops, metres)),
								Option.map(stop => {
									ctx.face(stop.spot.yaw)
								})
							)
						}
					},
					toggleDevMap: () => {
						this.toggleDevMap()
					},
					toggleInk: () => {
						Option.map(this.room, room => {
							const practice: Practice = room.practice
							practice.ink = !practice.ink
							ctx.sheet.close()
						})
					},
					toggleLagoon: () => {
						this.toggleDevMap({lagoon: true})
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
		if (Option.isNone(this.room) || Option.isSome(this.left)) friends.rest({on: true})
		this.left = Option.none()
		this.room = Option.some(room)
	}

	toggleDevMap(options: {lagoon?: boolean} = {}) {
		const ctx = Option.getOrUndefined(this.context)
		if (this.switching || Predicate.isUndefined(ctx)) return
		if (this.inDevMap && Option.isSome(this.lagoon) === (options.lagoon === true)) {
			ctx.sheet.close()
			this.exitIsolatedRoom()
			return
		}
		this.switching = true
		this.loadingLagoon = options.lagoon === true
		ctx.run(
			Effect.gen({self: this}, function* () {
				const [arenaMod, practiceMod] = yield* Effect.all(
					[Effect.promise(() => import('#dev/arena.ts')), Effect.promise(() => import('#dev/practice.ts'))],
					{concurrency: 'unbounded'}
				)
				yield* ctx.engine.country
				const cove = yield* options.lagoon === true
					? Effect.flatMap(
							Effect.promise(() => import('#render/lagoon.ts')),
							program => program.openLagoon(ctx.engine)
						)
					: Effect.void
				// The lobby may disconnect or the whole game may close during the download.
				const friends = this.admin
				if (Predicate.isUndefined(friends)) {
					cove?.landmark.destroy()
					return
				}
				if (Option.isSome(this.room)) {
					this.stopBenchmark()
					this.releaseMap()
				}
				if (Predicate.isObject(cove)) {
					const practice = new practiceMod.Practice(
						cove.land,
						friends,
						{...this.roomSeed(friends, ctx.seconds()), colour: -1},
						cove.land.places
					)
					ctx.loader.clear()
					ctx.setScenery(Option.some(cove.land), {shoulder: true})
					ctx.sheet.close()
					this.openRoom(friends, {
						arena: Option.some(cove.land.places),
						collision: Option.some(cove.land),
						lagoon: Option.some(cove.landmark),
						practice
					})
				} else {
					const arena = arenaMod.createDevArena()
					ctx.loader.clear()
					ctx.engine.add(DEV_ARENA_KEY, arenaMod.devArenaStretch(arena))
					ctx.setScenery(Option.some(arena), {shoulder: false})
					const practice = new practiceMod.Practice(arena, friends, this.roomSeed(friends, ctx.seconds()))
					this.openRoom(friends, {
						arena: Option.some(arenaMod.ARENA_PLACES),
						collision: Option.some(arena),
						lagoon: Option.none(),
						practice
					})
				}
			}).pipe(
				Effect.scoped,
				Effect.ignoreCause({log: 'Warn', message: 'Dev map failed to open'}),
				Effect.ensuring(
					Effect.sync(() => {
						this.switching = false
						this.loadingLagoon = false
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
				this.openRoom(friends, {arena: Option.none(), collision: Option.none(), lagoon: Option.none(), practice})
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
		const isAdmin = Predicate.isNotUndefined(this.admin)
		if (isAdmin && Option.isNone(this.ui)) {
			this.mountAdminUi()
		} else if (!isAdmin) {
			this.exitIsolatedRoom()
			if (Option.isSome(this.ui)) this.teardownUi()
		}
		Option.map(this.ui, ui => {
			ui.dev.update(this.currentSnapshot())
		})
		// Wait only for a reconnecting session. Once it is gone there is
		// no lobby handshake left to finish before freeing the isolated map.
		Option.map(this.left, left => {
			if (
				performance.now() - left < PATIENCE &&
				Option.exists(this.friends.current, friends => friends.lost() && !friends.full())
			) {
				return
			}
			this.shutRoom()
		})
	}

	private releaseMap() {
		if (this.inDevMap) {
			Option.map(this.context, ctx => {
				Option.match(this.lagoon, {
					onNone: () => ctx.engine.drop(DEV_ARENA_KEY),
					onSome: lagoon => {
						lagoon.destroy()
					}
				})
				ctx.setScenery(Option.none(), {shoulder: false})
			})
		}
	}

	private shutRoom() {
		this.releaseMap()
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
		const resting = Option.isSome(this.room)
		this.shutRoom()
		this.context = Option.none()
		if (!resting) return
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
			Option.flatMap(this.room, room => room.collision),
			edges,
			view
		)
	}
}
