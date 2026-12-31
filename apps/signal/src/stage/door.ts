// The Gateway-admin tab drives the same lobby as the other players.
import {Array, Effect, Function, MutableHashMap, Option, Predicate, Record, Tuple, pipe} from 'effect'
import type {MutableRef} from 'effect'

import type {HttpClient} from 'effect/http'

import type {Friends} from './friends.ts'

import {Bench} from '#dev/bench.ts'
import type {Result} from '#dev/bench.ts'
import type {DevTab} from '#dev/pages.ts'
import type {Shapes} from '#dev/shapes.ts'
import type {Edges} from '#hands/glass.ts'
import {Lens} from '#hands/lens.ts'
import {AdminAction} from '#lobby/contract.ts'
import type {AdminSheetHost} from '#menu/sheet.ts'
import type {ChipBatch} from '#render/chip-clock.ts'
import type {Engine, RenderStateOptions} from '#render/engine.ts'
import type {BossHalf} from '#rules/encounter.ts'
import {ENEMY_KINDS, enemyAt, numberOfEnemy} from '#rules/kinds.ts'
import type {EnemyName} from '#rules/kinds.ts'
import type {Land} from '#rules/land.ts'
import type {Manner} from '#rules/mind.ts'
import {CLEAR} from '#rules/weather.ts'
import type {SkyKind} from '#rules/weather.ts'

// Metres within which a boss counts as beside him: from the way in to the far side of its floor.
const BESIDE = 45

type AdminUi = {readonly dev: DevTab; readonly shapes: Shapes}
export type DoorContext = {
	readonly engine: Engine
	readonly face: (yaw: number) => void
	readonly land: Land
	readonly measured: (results: readonly Result[]) => void
	readonly release: () => void
	readonly run: (effect: Effect.Effect<void, never, HttpClient.HttpClient>) => void
	readonly sheet: AdminSheetHost
}

export class Door {
	private readonly friends: MutableRef.MutableRef<Option.Option<Friends>>
	private ui = Option.none<AdminUi>()
	// Asked for once each time the server says that he may: one that does not come is not asked for with every picture.
	private asked = false
	// A drag may deliver hundreds of samples. Every accepted change renews every seat's checkpoint.
	private readonly changes = MutableHashMap.empty<typeof SkyKind.Type, number>()
	private sent = -Infinity
	private ink = false
	private bench = Option.none<Bench>()
	private showShapes = false
	private results: readonly Result[] = []
	private lastManner: typeof Manner.Type = 'fight'
	private lastUndying = false
	private context = Option.none<DoorContext>()

	constructor(friends: MutableRef.MutableRef<Option.Option<Friends>>) {
		this.friends = friends
	}

	bind(context: DoorContext) {
		this.context = Option.some(context)
	}

	get line() {
		return this.friends.current
	}
	get benchmark() {
		return Option.getOrUndefined(this.bench)
	}
	get admin() {
		if (Option.isNone(this.context)) return
		return Option.getOrUndefined(Option.filter(this.friends.current, session => session.link.admin))
	}

	private currentSnapshot(ctx: DoorContext) {
		const phone = Option.flatMap(Option.fromUndefinedOr(this.admin), admin => admin.link.phone)
		Option.map(phone, at => {
			this.lastManner = at.live.m.manner
			this.lastUndying = Option.exists(at.live.m.fighter(at.slot), me => me.least > 0)
		})
		const standing = this.admin?.standing() ?? []
		const foes = Array.filter(standing, one => one.body.kind.foe)
		const me = Array.findFirst(standing, one => one.nth === 0)
		const sky = Option.match(phone, {onNone: Function.constant(CLEAR), onSome: at => at.live.sky})
		return {
			benchProgress: Option.map(this.bench, bench => bench.share),
			canSpawn: Option.exists(phone, at => at.live.canSpawn),
			foeCount: foes.length,
			foeCounts: pipe(
				ENEMY_KINDS,
				Array.map(kind =>
					Tuple.make(
						kind.name,
						Array.countBy(foes, one => one.body.kind.name === kind.name)
					)
				),
				Record.fromEntries
			),
			fog: sky.fog,
			halves: pipe(
				standing,
				Array.filter(
					one =>
						one.body.kind.role === 'boss' &&
						!one.body.dead &&
						Option.exists(me, other => Math.hypot(other.at.x - one.at.x, other.at.z - one.at.z) < BESIDE)
				),
				Array.map(one => {
					const half: typeof BossHalf.Type = one.body.secondHalf ? 'second' : 'first'
					return Tuple.make(one.body.kind.name, half)
				}),
				Record.fromEntries
			),
			hour: sky.hour,
			ink: this.ink,
			manner: this.lastManner,
			places: ctx.land.places,
			rain: sky.rain,
			results: this.results,
			shapes: this.showShapes,
			undying: this.lastUndying,
			wind: sky.wind
		}
	}

	private mountAdminUi() {
		const ctx = Option.getOrUndefined(this.context)
		if (this.asked || Predicate.isUndefined(ctx)) return
		this.asked = true
		const runBenchmark = this.startBenchmark
		ctx.run(
			Effect.ignoreCause(
				Effect.gen({self: this}, function* () {
					const [pagesMod, shapesMod] = yield* Effect.all(
						[Effect.promise(() => import('#dev/pages.ts')), Effect.promise(() => import('#dev/shapes.ts'))],
						{concurrency: 'unbounded'}
					)
					if (Predicate.isUndefined(this.admin) || Option.isSome(this.ui)) return
					const shapes = new shapesMod.Shapes()
					const dev = new pagesMod.DevTab(this.currentSnapshot(ctx), {
						clearEnemies: () => this.admin?.link.sendAdmin(AdminAction.cases.Clear.make({})),
						dismissResults: () => {
							this.results = []
						},
						runBenchmark,
						setNoDeath: on => {
							this.lastUndying = on
							this.admin?.link.sendAdmin(AdminAction.cases.NoDeath.make({on}))
						},
						setSky: (kind, value) => {
							MutableHashMap.set(this.changes, kind, value)
						},
						setStance: manner => {
							this.lastManner = manner
							this.admin?.link.sendAdmin(AdminAction.cases.Stance.make({manner}))
						},
						spawnEnemy: (kind: typeof EnemyName.Type) => {
							this.admin?.link.sendAdmin(AdminAction.cases.Spawn.make({kind}))
							if (enemyAt(numberOfEnemy(kind)).role === 'boss') ctx.sheet.close()
						},
						stopBenchmark: () => {
							this.stopBenchmark()
						},
						teleport: place => {
							this.visit(ctx, place)
							ctx.sheet.close()
						},
						toggleInk: () => {
							this.ink = !this.ink
							ctx.sheet.close()
						},
						toggleShapes: () => {
							this.showShapes = !this.showShapes
							if (!this.showShapes) shapes.clear()
						},
						turnBoss: (kind, half) => {
							this.admin?.link.sendAdmin(AdminAction.cases.Turn.make({half, kind}))
							ctx.sheet.close()
						}
					})
					ctx.sheet.attach(dev)
					this.ui = Option.some({dev, shapes})
				}),
				{log: 'Warn', message: 'Admin Dev tab failed to load'}
			)
		)
	}

	private visit(ctx: DoorContext, place: number) {
		const spot = ctx.land.places[place]?.spot
		if (Predicate.isUndefined(spot)) return
		this.admin?.link.sendAdmin(AdminAction.cases.Teleport.make({place}))
		ctx.face(spot.yaw)
	}
	private readonly startBenchmark = () => {
		const ctx = Option.getOrUndefined(this.context)
		if (Predicate.isUndefined(ctx) || Predicate.isUndefined(this.admin) || Option.isSome(this.bench)) return
		this.results = []
		ctx.release()
		ctx.sheet.measuring()
		this.bench = Option.some(
			new Bench({
				ends: results => {
					this.results = results
					ctx.measured(results)
					this.stopBenchmark()
				},
				fence: () => ctx.engine.fence(),
				places: ctx.land.places,
				visit: index => this.visit(ctx, index)
			})
		)
	}
	private stopBenchmark() {
		this.bench = Option.none()
		Option.map(this.context, ctx => {
			ctx.release()
			ctx.sheet.showDev()
		})
	}
	private sendsWeather(admin: Friends, now: number) {
		if (now - this.sent < 100 || MutableHashMap.size(this.changes) === 0) return
		for (const entry of this.changes) {
			admin.link.sendAdmin(AdminAction.cases.Weather.make({field: entry[0], value: entry[1]}))
		}
		MutableHashMap.clear(this.changes)
		this.sent = now
	}
	watch(now: number) {
		const ctx = Option.getOrUndefined(this.context)
		if (Predicate.isUndefined(ctx)) return
		const admin = this.admin
		if (Predicate.isUndefined(admin)) {
			this.asked = false
			if (Option.isSome(this.ui)) this.teardownUi()
			return
		}
		this.mountAdminUi()
		this.sendsWeather(admin, now)
		if (Option.isSome(this.bench) && admin.link.waitReason !== 'connected') this.stopBenchmark()
		this.benchmark?.step(now)
		Option.map(this.ui, ui => ui.dev.update(this.currentSnapshot(ctx)))
	}
	private teardownUi() {
		this.bench = Option.none()
		Option.map(this.context, ctx => {
			ctx.release()
			ctx.sheet.detach()
		})
		Option.map(this.ui, ui => ui.shapes.remove())
		this.ui = Option.none()
		MutableHashMap.clear(this.changes)
		this.showShapes = false
		this.ink = false
	}
	readonly closed = Effect.sync(() => {
		this.teardownUi()
		this.context = Option.none()
	})
	get gaze() {
		return Option.map(this.bench, bench => bench.sway)
	}
	get mode() {
		return Option.isSome(this.bench) ? 'benchmark' : 'friends'
	}
	chip(batch: ChipBatch) {
		this.benchmark?.chip(batch)
	}
	get look() {
		return (this.ink ? {flip: true, style: 0} : {}) satisfies RenderStateOptions
	}
	shapes(edges: Edges, view: Float32Array<ArrayBuffer>) {
		if (!this.showShapes) return
		const ctx = Option.getOrUndefined(this.context)
		const session = this.admin
		if (Predicate.isUndefined(ctx) || Predicate.isUndefined(session)) return
		const lens = new Lens({...edges, corner: 0}, view)
		Option.map(session.player(), player => {
			Option.map(this.ui, ui => ui.shapes.draw(session, ctx.land, player.me.place, lens))
		})
	}
}
