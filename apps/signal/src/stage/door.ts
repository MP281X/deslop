// The Gateway-admin tab drives the same lobby as the other players.
import {Array, Effect, Function, MutableHashMap, Option, Predicate} from 'effect'
import type {MutableRef} from 'effect'

import type {HttpClient} from 'effect/http'

import type {Friends} from './friends.ts'
import {LATER, Retries, takeTurn} from './retries.ts'
import type {World} from './running.ts'
import type {Watch} from './watch.ts'

import {Bench} from '#dev/bench.ts'
import type {Result} from '#dev/bench.ts'
import type {Shapes} from '#dev/shapes.ts'
import type {Edges} from '#hands/glass.ts'
import {Lens} from '#hands/lens.ts'
import {AdminAction} from '#lobby/contract.ts'
import type {ChipBatch} from '#render/chip-clock.ts'
import type {Engine, RenderStateOptions} from '#render/engine.ts'
import type {BossHalf} from '#rules/encounter.ts'
import {enemyAt, numberOfEnemy} from '#rules/kinds.ts'
import type {EnemyName} from '#rules/kinds.ts'
import type {Land, SpawnPoint} from '#rules/land.ts'
import type {Flat} from '#rules/math.ts'
import type {Manner} from '#rules/mind.ts'
import {CLEAR} from '#rules/weather.ts'
import type {SkyKind} from '#rules/weather.ts'

export type DoorOptions = {
	readonly approach: (at: {readonly x: number; readonly yaw?: number; readonly z: number}) => void
	readonly engine: Engine
	readonly friends: MutableRef.MutableRef<Option.Option<Friends>>
	readonly land: Land
	// Loads the page anew if the server has another version by now.
	readonly renew: Effect.Effect<void, never, HttpClient.HttpClient>
	readonly run: (effect: Effect.Effect<void, never, HttpClient.HttpClient>) => void
	readonly watch: Watch
	readonly world: World
}

export class Door {
	private readonly on: DoorOptions
	// While he may, and once it has come.
	private drawn = Option.none<Shapes>()
	private asked = false
	private crossing = Option.none<{readonly spot: SpawnPoint; readonly until: number}>()
	private previous: Flat = {x: 0, z: 0}
	private readonly retries = new Retries(LATER)
	// A drag may deliver hundreds of samples. Every accepted change renews every seat's checkpoint.
	private readonly changes = MutableHashMap.empty<typeof SkyKind.Type, number>()
	private sent = -Infinity
	private bench = Option.none<Bench>()
	// What the tab shows and changes. The last two are the server's, as he last heard them or asked for them.
	ink = false
	bared = false
	results: readonly Result[] = []
	manner: typeof Manner.Type = 'fight'
	undying = false

	constructor(options: DoorOptions) {
		this.on = options
	}

	get line() {
		return this.on.friends.current
	}
	get benchmark() {
		return Option.getOrUndefined(this.bench)
	}
	get admin() {
		return Option.getOrUndefined(Option.filter(this.line, session => session.link.admin))
	}
	private get phone() {
		return this.admin?.link.phone ?? Option.none()
	}
	get places() {
		return this.on.land.places
	}
	get foes() {
		return Array.filter(this.admin?.standing() ?? [], one => one.body.kind.foe)
	}
	get canSpawn() {
		return Option.exists(this.phone, at => at.live.canSpawn)
	}
	get sky() {
		return Option.match(this.phone, {onNone: Function.constant(CLEAR), onSome: at => at.live.sky})
	}
	get share() {
		return Option.map(this.bench, bench => bench.share)
	}

	private mount() {
		if (this.asked) return
		this.asked = true
		this.on.run(
			Effect.all(
				{pages: Effect.promise(() => import('#dev/pages.ts')), shapes: Effect.promise(() => import('#dev/shapes.ts'))},
				{concurrency: 'unbounded'}
			).pipe(
				Effect.map(loaded => {
					this.retries.works()
					if (Predicate.isUndefined(this.admin) || Option.isSome(this.drawn)) return
					const shapes = new loaded.shapes.Shapes()
					this.on.world.sheet.attach(new loaded.pages.DevTab(this))
					this.drawn = Option.some(shapes)
				}),
				Effect.catchCause(cause =>
					Effect.logWarning('Admin Dev tab failed to load', cause).pipe(
						Effect.andThen(takeTurn(this.retries, this.on.renew)),
						Effect.andThen(
							Effect.sync(() => {
								this.asked = false
							})
						)
					)
				)
			)
		)
	}

	clear() {
		this.admin?.link.sendAdmin(AdminAction.cases.Clear.make({}))
	}
	spawn(kind: typeof EnemyName.Type) {
		this.admin?.link.sendAdmin(AdminAction.cases.Spawn.make({kind}))
		if (enemyAt(numberOfEnemy(kind)).role === 'boss') this.on.world.sheet.close()
	}
	turnBoss(kind: typeof EnemyName.Type, half: typeof BossHalf.Type) {
		this.admin?.link.sendAdmin(AdminAction.cases.Turn.make({half, kind}))
		this.on.world.sheet.close()
	}
	spare() {
		this.undying = !this.undying
		this.admin?.link.sendAdmin(AdminAction.cases.NoDeath.make({on: this.undying}))
	}
	stance(manner: typeof Manner.Type) {
		this.manner = manner
		this.admin?.link.sendAdmin(AdminAction.cases.Stance.make({manner}))
	}
	weather(kind: typeof SkyKind.Type, value: number) {
		MutableHashMap.set(this.changes, kind, value)
	}
	teleport(place: number) {
		this.visit(place)
		this.on.world.sheet.close()
	}
	toggleInk() {
		this.ink = !this.ink
		this.on.world.sheet.close()
	}
	toggleShapes() {
		this.bared = !this.bared
		if (!this.bared) Option.map(this.drawn, shapes => shapes.clear())
	}

	private visit(place: number) {
		const spot = this.places[place]?.spot
		if (Predicate.isUndefined(spot)) return
		this.admin?.link.sendAdmin(AdminAction.cases.Teleport.make({place}))
		this.crossing = Option.none()
		if (Math.hypot(spot.x - this.previous.x, spot.z - this.previous.z) <= 32) {
			this.on.world.camera.face(spot.yaw)
			return
		}
		this.on.approach(spot)
		this.crossing = Option.some({spot, until: performance.now() + 10_000})
	}

	// Turning at the departure point would summon a second horizon
	// there while the workers should be making the destination.
	arrives(at: Flat) {
		Option.map(this.crossing, trip => {
			if (performance.now() <= trip.until) {
				if (Math.hypot(at.x - this.previous.x, at.z - this.previous.z) < 16) return
				if (Math.hypot(trip.spot.x - at.x, trip.spot.z - at.z) < 32) this.on.world.camera.face(trip.spot.yaw)
			}
			this.crossing = Option.none()
		})
		this.previous = at
	}
	startBenchmark() {
		if (Predicate.isUndefined(this.admin) || Option.isSome(this.bench)) return
		this.results = []
		this.on.world.hands.release()
		this.on.world.sheet.measures()
		this.bench = Option.some(
			new Bench({
				ends: results => {
					this.results = results
					this.on.watch.measured(results)
					this.stopBenchmark()
				},
				fence: () => this.on.engine.fence(),
				places: this.places,
				visit: index => this.visit(index)
			})
		)
	}
	stopBenchmark() {
		this.bench = Option.none()
		this.on.world.hands.release()
		this.on.world.sheet.showDev()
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
		const admin = this.admin
		if (Predicate.isUndefined(admin)) {
			this.asked = false
			if (Option.isSome(this.drawn)) this.close()
			return
		}
		this.mount()
		this.sendsWeather(admin, now)
		if (Option.isSome(this.bench) && admin.link.waitReason !== 'connected') this.stopBenchmark()
		this.benchmark?.step(now)
		Option.map(this.phone, at => {
			this.manner = at.live.m.manner
			this.undying = Option.exists(at.live.m.fighter(at.slot), me => me.least > 0)
		})
	}
	close() {
		this.bench = Option.none()
		this.on.world.hands.release()
		this.on.world.sheet.detach()
		Option.map(this.drawn, shapes => shapes.remove())
		this.drawn = Option.none()
		MutableHashMap.clear(this.changes)
		this.bared = false
		this.ink = false
	}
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
		const session = this.admin
		if (!this.bared || Predicate.isUndefined(session)) return
		const lens = new Lens({...edges, corner: 0}, view)
		Option.map(Option.all({player: session.player(), shapes: this.drawn}), one => {
			one.shapes.draw(session, this.on.land, one.player.me.place, lens)
		})
	}
}
