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
	Tuple,
	pipe
} from 'effect'

import {Actors} from './actors.ts'
import type {OpeningScreen} from './opening.ts'
import {playerOf} from './player.ts'
import {markStartPhase} from './start-record.ts'
import type {StartRecordSnapshot, StartTracker} from './start-record.ts'

import {FOE_LOOK, HERO_LOOK} from '#figure/looks.ts'
import type {Look} from '#figure/looks.ts'
import {Hands, makeBrushes} from '#hands/hands.ts'
import type {Player} from '#hands/hands.ts'
import type {Standing} from '#hands/marks.ts'
import {createEngine} from '#render/engine.ts'
import type {CameraTuple, Engine} from '#render/engine.ts'
import type {FigureAsset} from '#render/figure.ts'
import {Game} from '#rules/game.ts'
import type {Land} from '#rules/land.ts'
import {createTestLand} from '#rules/land.ts'
import {clamp} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'
import {HZ} from '#rules/wire.ts'
import type {ActorInput} from '#rules/wire.ts'
import {StretchLoader, createWorkerBackend} from '#stretch/loader.ts'
import type {WorkerBackend} from '#stretch/loader.ts'
import type {StretchSpec} from '#stretch/spec.ts'

const DEFAULT_STRETCHES: readonly StretchSpec[] = [
	{builder: 'test-land', from: -20, id: 'test-0', recipe: {fromZ: -20, toZ: 30}, to: 30},
	{builder: 'test-land', from: 30, id: 'test-1', recipe: {fromZ: 30, toZ: 80}, to: 80}
]

const GPU_FATAL_RE = /WebGPU|adapter|shader-f16/iu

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
	readonly frame: (listener: {readonly x: number; readonly y: number; readonly yaw: number; readonly z: number}) => void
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
	readonly onFirstFrame: (land: Land) => void
	readonly opening: OpeningScreen
	readonly screen: HTMLElement
	readonly tracker: StartTracker
}

// Temporary plain camera seam until the rewritten hands/camera + moves/92 modules freeze together.
export type CameraRig = {
	readonly pitch: number
	readonly step: (target: {readonly x: number; readonly y: number; readonly z: number}, aspect: number) => CameraTuple
	readonly turn: (dx: number, dy: number) => void
	readonly yaw: number
}

export function createPlainCamera(): CameraRig {
	const state = {pitch: -0.22, yaw: 0}
	return {
		get pitch() {
			return state.pitch
		},
		step(target, aspect) {
			const dist = aspect >= 1 ? 5.2 : 5.8
			const fov = (aspect >= 1 ? 42 : 50) * (Math.PI / 180)
			return Tuple.make(
				target.x - Math.sin(state.yaw) * Math.cos(state.pitch) * dist,
				target.y + 1.55 - Math.sin(state.pitch) * dist,
				target.z - Math.cos(state.yaw) * Math.cos(state.pitch) * dist,
				state.yaw,
				state.pitch,
				fov
			)
		},
		turn(dx, dy) {
			state.yaw -= dx * 0.006
			state.pitch = clamp(state.pitch - dy * 0.004, -0.58, 0.2)
		},
		get yaw() {
			return state.yaw
		}
	}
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

	const camera = createPlainCamera()
	// Local runner lets the player stand and steer in the first 40 m before Piece 2 connects to the lobby.
	const localGame = new Game(createTestLand())
	localGame.start(0)
	localGame.join(0)
	const localStepOrigin = MutableRef.make(nowMs())

	function syncSize() {
		const dpr = Number.min(devicePixelRatio > 0 ? devicePixelRatio : 1, 3)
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
			return hands.ask({lock: -1, yaw: camera.yaw})
		}
		const backend = yield* createWorkerBackend()
		const edges = yield* Effect.forkScoped(hands.prepare(playerOf(localGame, 0)))
		const hero = yield* Effect.forkScoped(loadFigure(backend, HERO_LOOK))
		markStartPhase('gpu:start')
		const engine: Engine = yield* createEngine(canvas, {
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
		const feelSent = MutableRef.make(false)
		const frameGaps = Array.empty<number>()
		const scriptTimes = Array.empty<number>()

		function stepFrame() {
			if (!alive.current) return
			syncSize()
			const frameStart = nowMs()
			const dt = frameStart - lastMs.current
			lastMs.current = frameStart
			if (firstShown.current && dt > 0 && dt < 500) frameGaps[frameGaps.length] = dt
			firstShown.current = true

			const turned = hands.tick(frameStart, dt)
			camera.turn(turned.x, turned.y)

			const focus = pipe(
				options.friends.current,
				Option.flatMap(session => session.tick(frameStart, readControlInput)),
				Option.getOrElse(() => {
					const targetTick = Math.floor(((frameStart - localStepOrigin.current) * HZ) / 1000)
					while (localGame.m.tick < targetTick && localGame.m.tick - targetTick > -12) {
						localGame.step([readControlInput()])
					}
					const actor = localGame.v[0]
					return {seconds: localGame.m.tick / HZ, x: actor?.x ?? 0, y: actor?.y ?? 0, z: actor?.z ?? 0}
				})
			)

			const aspect = canvas.width / Number.max(1, canvas.height)
			const cam = camera.step(focus, aspect)
			Option.map(options.friends.current, session => {
				session.frame({x: cam[0], y: cam[1], yaw: cam[3], z: cam[2]})
			})

			const player = pipe(
				options.friends.current,
				Option.flatMap(session => session.player()),
				Option.orElse(() => playerOf(localGame, 0))
			)
			const alone = Array.map(
				Option.toArray(player),
				one => ({at: focus, body: one.me, left: 1, nth: 0}) satisfies Standing
			)
			const standing = pipe(
				options.friends.current,
				Option.map(session => session.standing()),
				Option.filter(Array.isReadonlyArrayNonEmpty),
				Option.getOrElse(Function.constant(alone))
			)
			const eye = new Vec(cam[0], cam[1], cam[2])
			actors.show(standing, eye, dt / 1000)
			const scene = {
				at: frameStart,
				eye: {at: eye, pitch: cam[4], yaw: cam[3]},
				lock: -1,
				player,
				seconds: dt / 1000,
				standing
			}

			const planned = loader.plan(focus.z)
			for (const task of planned) {
				runStretch(Effect.ignore(task, {log: 'Warn', message: 'Stretch load failed'}))
			}
			loader.stepUpload()

			engine.draw({
				cam,
				glass: (pass, view) => {
					hands.draw(pass, brushes, view, scene)
				},
				seconds: focus.seconds,
				time: frameStart / 1000
			})
			if (!openingDone.current) {
				openingDone.current = true
				everRan.current = true
				bootFailures.current = 0
				options.tracker.noteFirst()
				options.tracker.noteRuns()
				markStartPhase('first')
				options.onFirstFrame(localGame.land)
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
