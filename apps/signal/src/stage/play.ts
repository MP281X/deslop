// Piece 1 game loop: WebGPU renderer, stretch loader, local running rules and camera seam.
// Friends transport, fight sound, minds and blows arrive in Piece 2 (lobby/friends.ts) after the first picture.
import {
	Array,
	Cause,
	Clock,
	Deferred,
	Duration,
	Effect,
	Fiber,
	FiberSet,
	Function,
	MutableRef,
	Number,
	Option,
	String,
	pipe
} from 'effect'

import {Actors} from './actors.ts'
import type {OpeningScreen} from './opening.ts'
import {playerOf} from './player.ts'
import {markStartPhase} from './start-record.ts'
import type {StartRecordSnapshot, StartTracker} from './start-record.ts'

import cityUrl from '#bin/lisbon.bin?url'
import {FOE_LOOK, HERO_LOOK} from '#figure/looks.ts'
import type {Look} from '#figure/looks.ts'
import {Arrival} from '#figure/settle.ts'
import {Camera} from '#hands/camera.ts'
import {CityView} from '#hands/city-view.ts'
import {Hands, makeBrushes} from '#hands/hands.ts'
import type {Player} from '#hands/hands.ts'
import type {Standing} from '#hands/marks.ts'
import type {Effects} from '#paint/effects.ts'
import {createEngine} from '#render/engine.ts'
import type {Engine} from '#render/engine.ts'
import type {FigureAsset} from '#render/figure.ts'
import {City} from '#rules/city.ts'
import type {WireEvent} from '#rules/frame.ts'
import {Game} from '#rules/game.ts'
import type {Land} from '#rules/land.ts'
import {Vec} from '#rules/vector.ts'
import {HZ} from '#rules/wire.ts'
import type {ActorInput} from '#rules/wire.ts'
import farUrl from '#stretch/far.bin?url'
import formsUrl from '#stretch/forms.bin?url'
import lifeUrl from '#stretch/life.bin?url'
import townUrl from '#stretch/lisbon.bin?url'
import {StretchLoader, createWorkerBackend, loadParcel} from '#stretch/loader.ts'
import type {WorkerBackend} from '#stretch/loader.ts'
import line98 from '#stretch/m98.bin?url'
import line160 from '#stretch/m160.bin?url'
import line214 from '#stretch/m214.bin?url'
import line304 from '#stretch/m304.bin?url'
import line394 from '#stretch/m394.bin?url'
import line484 from '#stretch/m484.bin?url'
import line560 from '#stretch/m560.bin?url'
import line650 from '#stretch/m650.bin?url'
import line740 from '#stretch/m740.bin?url'
import {animate} from '#stretch/motion.ts'
import sightUrl from '#stretch/sight.bin?url'
import type {StretchSpec} from '#stretch/spec.ts'
import {formsOf} from '#stretch/town.ts'

const GPU_FATAL_RE = /WebGPU|adapter|shader-f16/iu

const DEFAULT_STRETCHES: readonly StretchSpec[] = [
	{builder: townUrl, from: -20, id: 'lisbon', recipe: {}, to: 104.5},
	{builder: lifeUrl, from: -20, id: 'lisbon-life', recipe: {}, to: 104.5},
	{builder: farUrl, from: -20, id: 'far', recipe: {country: 1}, to: 880},
	{builder: line98, from: 104.5, id: 'm98', recipe: {country: 1}, to: 160},
	{builder: line160, from: 160, id: 'm160', recipe: {country: 1}, to: 214},
	{builder: line214, from: 214, id: 'm214', recipe: {country: 1}, to: 304},
	{builder: line304, from: 304, id: 'm304', recipe: {country: 1}, to: 394},
	{builder: line394, from: 394, id: 'm394', recipe: {country: 1}, to: 484},
	{builder: line484, from: 484, id: 'm484', recipe: {country: 1}, to: 560},
	{builder: line560, from: 560, id: 'm560', recipe: {country: 1}, to: 650},
	{builder: line650, from: 650, id: 'm650', recipe: {country: 1}, to: 740},
	{builder: line740, from: 740, id: 'm740', recipe: {country: 1}, to: 880}
]

export type FeelingSnapshot = {
	readonly fps: number
	readonly height: number
	readonly late: number
	readonly middle: number
	readonly opened: number
	readonly people: number
	readonly ratio: number
	readonly script: number
	readonly slowest: number
	readonly width: number
}

export type FriendsSession = {
	readonly feel: (feeling: FeelingSnapshot) => void
	readonly frame: (
		listener: {readonly x: number; readonly y: number; readonly yaw: number; readonly z: number},
		focus: {readonly seconds: number; readonly x: number; readonly y: number; readonly z: number},
		noise: Uint8Array
	) => readonly WireEvent[]
	readonly people: () => number
	readonly player: () => Option.Option<Player>
	readonly reportStart: (record: StartRecordSnapshot) => void
	readonly standing: () => readonly Standing[]
	readonly tick: (
		nowMs: number,
		readInput: (tick: number) => ActorInput
	) => Option.Option<{
		// Of the server's clock.
		readonly seconds: number
		readonly x: number
		readonly y: number
		readonly z: number
	}>
}

export type PlayOptions = {
	readonly friends: MutableRef.MutableRef<Option.Option<FriendsSession>>
	readonly onFirstFrame: (land: () => Land) => void
	readonly opening: OpeningScreen
	readonly screen: HTMLElement
	readonly tracker: StartTracker
}

function seaPlane(metres: number) {
	return (metres > 87 && metres < 140) || (metres > 224 && metres < 420) ? {plane: [0, 1, 0, 0] as const} : {}
}

function summarizeFeeling(options: {
	readonly canvas: HTMLCanvasElement
	readonly frameGaps: readonly number[]
	readonly openedMs: number
	readonly people: number
	readonly scriptTimes: readonly number[]
}) {
	const sortedGaps = Array.sort(options.frameGaps, Number.Order)
	const sortedScript = Array.sort(options.scriptTimes, Number.Order)
	const middle = sortedGaps[Math.floor(sortedGaps.length / 2)] ?? 16.6
	const slowest = Option.getOrElse(Array.last(sortedGaps), () => middle)
	const scriptMiddle = sortedScript[Math.floor(sortedScript.length / 2)] ?? 0
	const late = Array.countBy(sortedGaps, gap => gap > 18)
	return {
		fps: middle > 0 ? 1000 / middle : 60,
		height: options.canvas.height,
		late,
		middle,
		opened: options.openedMs,
		people: options.people,
		ratio: devicePixelRatio > 0 ? devicePixelRatio : 1,
		script: scriptMiddle,
		slowest,
		width: options.canvas.width
	} satisfies FeelingSnapshot
}

function loadFigure(backend: WorkerBackend, look: Look) {
	return Effect.map(backend.unpackFigure(look.pack), mesh => ({look, mesh}) satisfies FigureAsset)
}

export const playGame = Effect.fn('Stage.playGame')(function* (options: PlayOptions) {
	const clockService = yield* Clock.Clock
	function nowMs() {
		return Duration.toMillis(Duration.nanos(clockService.monotonicTimeNanosUnsafe()))
	}

	const openedAt = nowMs()
	const canvas = document.createElement('canvas')
	canvas.tabIndex = 0
	options.screen.replaceChildren(canvas)

	const calm = matchMedia('(prefers-reduced-motion: reduce)')
	// Both copies stand on the same plan, even before the first welcome.
	const scenery = yield* Effect.forkScoped(loadParcel(sightUrl))
	const forms = yield* pipe(loadParcel(formsUrl), Effect.map(formsOf), Effect.forkScoped)
	const bytes = yield* loadParcel(cityUrl)
	const city = new City(bytes)
	const localGame = new Game(city)
	localGame.start(0)
	localGame.join(0)
	const streets = new CityView(city, yield* Fiber.join(scenery))
	const camera = new Camera(streets)
	const arrival = new Arrival(localGame.land.start.hero)
	const localStepOrigin = MutableRef.make(nowMs())

	function syncSize() {
		const dpr = devicePixelRatio > 0 ? devicePixelRatio : 1
		const width = Number.max(1, Math.floor(options.screen.clientWidth * dpr))
		const height = Number.max(1, Math.floor(options.screen.clientHeight * dpr))
		if (canvas.width !== width || canvas.height !== height) {
			canvas.width = width
			canvas.height = height
		}
	}

	addEventListener('resize', syncSize)
	syncSize()

	const bootFailures = MutableRef.make(0)
	const everRan = MutableRef.make(false)
	const startReported = MutableRef.make(false)

	// Retry up to 3 times on transient boot failure (lab/kept/85-loading/source/loader/patches.mjs),
	// fail immediately when WebGPU/shader-f16 is unavailable, and recover on device loss.
	return yield* Effect.gen(function* () {
		const runStretch = yield* FiberSet.makeRuntime()
		const lost = yield* Deferred.make<string>()
		const hands = new Hands({
			canvas,
			land: localGame.land,
			run: effect => {
				runStretch(effect)
			},
			screen: options.screen,
			signal: yield* Effect.abortSignal
		})
		function readControlInput() {
			return hands.ask({lock: camera.track.slot, yaw: camera.track.yaw})
		}
		const models = yield* Fiber.join(forms)
		const backend = yield* createWorkerBackend(models)
		const edges = yield* Effect.forkScoped(hands.prepare(playerOf(localGame, 0)))
		const hero = yield* Effect.forkScoped(loadFigure(backend, HERO_LOOK))
		markStartPhase('gpu:start')
		const paint = MutableRef.make(Option.none<Effects>())
		const engine: Engine = yield* createEngine(canvas, {
			animate,
			effects: pass => {
				Option.map(paint.current, fx => fx.draw(pass))
			},
			models,
			onDeviceLost: reason => {
				Deferred.doneUnsafe(lost, Effect.succeed(reason))
			}
		})
		const actors = new Actors(engine.cast)
		const brushes = yield* makeBrushes(engine.device, engine.glass)
		options.tracker.noteGpu()
		markStartPhase('gpu:ready')
		options.opening.progress(0.45)
		const loader = new StretchLoader({
			ahead: 1,
			backend,
			list: DEFAULT_STRETCHES,
			onPart: (name, workMs) => {
				options.tracker.notePart(name, workMs)
			},
			target: engine
		})
		yield* loader.first(0)
		yield* Fiber.join(edges)
		engine.cast.add(yield* Fiber.join(hero))
		options.tracker.noteLoad()
		markStartPhase('stretch:first')
		options.opening.progress(0.88)

		document.body.classList.add('on')
		document.body.classList.remove('failed')
		localStepOrigin.current = nowMs() - (localGame.m.tick * 1000) / HZ

		const alive = MutableRef.make(true)
		const rafId = MutableRef.make(0)
		const lastMs = MutableRef.make(nowMs())
		const firstShown = MutableRef.make(false)
		const openingDone = MutableRef.make(false)
		const uncovered = MutableRef.make(false)
		const feelSent = MutableRef.make(false)
		const frameGaps = Array.empty<number>()
		const scriptTimes = Array.empty<number>()

		function playerHere() {
			return pipe(
				options.friends.current,
				Option.flatMap(session => session.player()),
				Option.orElse(() => playerOf(localGame, 0))
			)
		}
		function stepFrame() {
			if (!alive.current) return
			syncSize()
			const frameStart = nowMs()
			const dt = frameStart - lastMs.current
			lastMs.current = frameStart
			if (firstShown.current && dt > 0 && dt < 500) frameGaps[frameGaps.length] = dt
			firstShown.current = true

			const turned = hands.tick(frameStart, dt)
			const seconds = Number.clamp(dt / 1000, {maximum: 0.05, minimum: 0.001})
			camera.track.turn(turned)
			Option.map(playerHere(), one => {
				camera.track.choose(one, seconds)
			})

			const focus = pipe(
				options.friends.current,
				Option.flatMap(session => session.tick(frameStart, readControlInput)),
				Option.getOrElse(() => {
					const targetTick = Math.floor(((frameStart - localStepOrigin.current) * HZ) / 1000)
					const until = Number.min(targetTick, localGame.m.tick + 12)
					if (until < targetTick) localStepOrigin.current = frameStart - (until * 1000) / HZ
					while (localGame.m.tick < until) {
						localGame.encounter()
						localGame.step([readControlInput()])
					}
					const actor = localGame.v[0]
					return {seconds: localGame.m.tick / HZ, x: actor?.x ?? 0, y: actor?.y ?? 0, z: actor?.z ?? 0}
				})
			)

			city.tick(Number.round(focus.seconds * HZ, 0))
			streets.sync()
			const aspect = canvas.width / Number.max(1, canvas.height)
			const player = playerHere()
			if (uncovered.current) arrival.step(seconds)
			const actual = camera.step(seconds, player, aspect)
			const cam = Option.match(player, {
				onNone: () => actual,
				onSome: one => arrival.lens(actual, one.me.rig.pelvis.at, aspect)
			})
			const events = Option.match(options.friends.current, {
				onNone: () => [],
				onSome: session => session.frame({x: cam[0], y: cam[1], yaw: cam[3], z: cam[2]}, focus, engine.noise)
			})
			const alone = Array.map(
				Option.toArray(player),
				one => ({at: focus, body: one.me, ink: 0, left: 1, nth: 0}) satisfies Standing
			)
			const standing = pipe(
				options.friends.current,
				Option.map(session => session.standing()),
				Option.filter(Array.isReadonlyArrayNonEmpty),
				Option.getOrElse(Function.constant(alone))
			)
			const eye = new Vec(cam[0], cam[1], cam[2])
			actors.show(standing, eye, seconds, arrival)
			const scene = {
				at: frameStart,
				eye: {at: eye, pitch: -camera.track.pitch, yaw: camera.track.yaw},
				lock: camera.track.slot,
				player,
				seconds,
				sees: (point: Vec) => camera.view.seen(point),
				standing
			}

			const metres = city.road.line.metres(focus.x, focus.z)
			const planned = openingDone.current ? loader.plan(metres) : []
			for (const task of planned) {
				runStretch(Effect.ignore(task, {log: 'Warn', message: 'Stretch load failed'}))
			}
			loader.stepUpload()

			const colour = Option.match(paint.current, {
				onNone: () => ({}),
				onSome: fx =>
					fx.update({
						aspect,
						calm: calm.matches,
						cam,
						clock: focus.seconds,
						events,
						pose: nth => actors.pose(nth),
						seconds,
						slot: Option.match(player, {onNone: Function.constant(0), onSome: one => one.me.slot}),
						standing,
						wall: frameStart / 1000
					})
			})
			engine.draw({
				cam,
				glass: (pass, view) => {
					if (arrival.marks) hands.draw(pass, brushes, view, scene)
				},
				...seaPlane(metres),
				seconds: focus.seconds,
				state: {
					...colour,
					gate: arrival.gate,
					hero: [focus.x, focus.y, focus.z],
					open: camera.sight.openings(seconds, calm.matches ? 60 : 30)
				},
				time: frameStart / 1000
			})
			if (!openingDone.current) {
				openingDone.current = true
				everRan.current = true
				bootFailures.current = 0
				options.tracker.noteFirst()
				options.tracker.noteRuns()
				markStartPhase('first')
				options.onFirstFrame(() => new City(bytes))
				runStretch(
					Effect.promise(() => import('#paint/effects.ts')).pipe(
						Effect.flatMap(program => program.makeEffects(engine, localGame.land)),
						Effect.map(fx => {
							paint.current = Option.some(fx)
						}),
						Effect.tapCause(cause => Deferred.succeed(lost, Cause.pretty(cause))),
						Effect.ignore({log: 'Error', message: 'Fight could not be drawn'})
					)
				)
				runStretch(
					Effect.promise(() => import('#figure/slim.ts')).pipe(
						Effect.flatMap(program => program.loadSlim(backend, engine.cast)),
						Effect.ignore({log: 'Warn', message: 'Distant bodies could not be loaded'})
					)
				)
				runStretch(
					loadFigure(backend, FOE_LOOK).pipe(
						Effect.map(engine.cast.add),
						Effect.ignore({log: 'Warn', message: 'The enemy did not arrive'})
					)
				)
				runStretch(
					Effect.andThen(
						options.opening.finish,
						Effect.sync(() => {
							uncovered.current = true
							options.tracker.noteReady()
							markStartPhase('ready')
						})
					)
				)
			}
			if (!startReported.current && options.tracker.snapshot().ready > 0) {
				Option.map(options.friends.current, session => {
					startReported.current = true
					session.reportStart(options.tracker.snapshot())
				})
			}
			scriptTimes[scriptTimes.length] = nowMs() - frameStart

			if (!feelSent.current && frameStart - openedAt >= 10_000 && frameGaps.length > 10) {
				Option.map(options.friends.current, session => {
					feelSent.current = true
					session.feel(
						summarizeFeeling({
							canvas,
							frameGaps,
							openedMs: frameStart - openedAt,
							people: session.people(),
							scriptTimes
						})
					)
				})
			}

			rafId.current = requestAnimationFrame(stepFrame)
		}

		rafId.current = requestAnimationFrame(stepFrame)

		yield* Effect.ensuring(
			Deferred.await(lost),
			Effect.sync(() => {
				alive.current = false
				cancelAnimationFrame(rafId.current)
				loader.destroy()
				engine.destroy()
			})
		)
	}).pipe(
		Effect.scoped,
		Effect.catchCause(cause => {
			const message = Cause.pretty(cause)
			if (Option.isSome(String.match(message, GPU_FATAL_RE))) {
				return Effect.failCause(cause)
			}
			if (!everRan.current) {
				bootFailures.current = Number.increment(bootFailures.current)
				if (bootFailures.current > 3) return Effect.failCause(cause)
			}
			return Effect.andThen(Effect.logWarning('Signal renderer restarting', message), Effect.sleep('200 millis'))
		}),
		Effect.forever,
		Effect.ensuring(
			Effect.sync(() => {
				removeEventListener('resize', syncSize)
			})
		)
	)
})
