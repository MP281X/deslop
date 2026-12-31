// Opens the game, plays it, and opens it again when its graphics are lost.
import {Cause, Deferred, Duration, Effect, Fiber, FiberSet, MutableRef, Option, String, pipe} from 'effect'

import type {HttpClient} from 'effect/http'

import {Canvas} from './canvas.ts'
import {Door} from './door.ts'
import type {OpeningScreen} from './opening.ts'
import {timed} from './phases.ts'
import {Pictures} from './pictures.ts'
import type {Phase} from './pictures.ts'
import {part} from './renew.ts'
import {GRAPHICS, Retries} from './retries.ts'
import {Wardrobe} from './wardrobe.ts'
import type {Watch} from './watch.ts'

import {FOE_LOOK, HERO_LOOK} from '#figure/looks.ts'
import type {Look} from '#figure/looks.ts'
import type {Player} from '#hands/hands.ts'
import type {Standing} from '#hands/subject.ts'
import {waitingThumbs} from '#hands/waiting.ts'
import type {Waiting} from '#hands/waiting.ts'
import type {Roster} from '#lobby/client.ts'
import type {AdminAction} from '#lobby/contract.ts'
import type {Effects} from '#paint/effects.ts'
import {createEngine} from '#render/engine.ts'
import type {FigureAsset} from '#render/figure.ts'
import {openLagoon} from '#render/lagoon.ts'
import type {WireEvent} from '#rules/frame.ts'
import type {Land} from '#rules/land.ts'
import type {Manner} from '#rules/mind.ts'
import type {Sky} from '#rules/weather.ts'
import type {ActorInput} from '#rules/wire.ts'
import type {SoundStats} from '#sound/lifecycle.ts'
import {StretchError, createWorkerBackend} from '#stretch/loader.ts'
import {SIGNS, pictured, standsStill} from '#stretch/signs.ts'

// Seconds the opening may show no sign of life before it is begun anew. Doubles on retry.
const STILL = 30
const GPU_FATAL_RE = /WebGPU|adapter/iu

export type PlayFocus = {
	// Of the server's clock.
	readonly seconds: number
	readonly sky: Readonly<Sky>
	readonly x: number
	readonly y: number
	readonly z: number
}

export type FriendsSession = {
	readonly admin: () => boolean
	readonly adminAction: (action: AdminAction) => void
	readonly away: Float64Array
	readonly canSpawn: () => boolean
	readonly dry: () => void
	readonly events: () => readonly WireEvent[]
	readonly foeCount: () => number
	readonly full: () => boolean
	// Sounds what was told, and what these bodies are doing.
	readonly hear: (
		told: readonly WireEvent[],
		standing: readonly Standing[],
		listener: {readonly x: number; readonly y: number; readonly yaw: number; readonly z: number},
		focus: PlayFocus
	) => void
	readonly lost: () => boolean
	readonly manner: () => typeof Manner.Type
	readonly network: (window: {readonly ends: boolean}) => {
		readonly delay: number
		readonly jitter: number
		readonly jump: number
		readonly ping: number
		readonly silence: number
		readonly wrong: number
	}
	readonly player: () => Option.Option<Player>
	readonly rename: (name: string) => void
	readonly roster: () => Option.Option<Roster>
	readonly sky: () => Readonly<Sky>
	readonly soundStats: (window: {readonly ends: boolean}) => SoundStats
	readonly standing: () => readonly Standing[]
	readonly substeps: () => {readonly replays: number; readonly substeps: number}
	readonly tick: (nowMs: number, readInput: (tick: number) => ActorInput, picture: number) => Option.Option<PlayFocus>
	readonly undying: () => boolean
	readonly waitReason: () => string
}

export type PlayOptions = {
	readonly friends: MutableRef.MutableRef<Option.Option<FriendsSession>>
	readonly onLand: (land: () => Land) => void
	readonly opening: OpeningScreen
	// Loads the page anew if the server has another version by now.
	readonly renew: Effect.Effect<void, never, HttpClient.HttpClient>
	readonly screen: HTMLElement
	readonly watch: Watch
}

// The page's own play, from its first attempt to open until the page is left.
class Page {
	phase: Phase = 'covered'
	// He has seen the game once: from then on what breaks is a pause and not a failed opening.
	ran = false
	readonly calm = matchMedia('(prefers-reduced-motion: reduce)')
	readonly canvas: Canvas
	readonly phone = matchMedia('(pointer: coarse)').matches
	readonly retries = new Retries(GRAPHICS)
	readonly waiting: Waiting

	constructor(options: PlayOptions, signal: AbortSignal) {
		this.canvas = new Canvas({
			device: this.phone ? 'phone' : 'desktop',
			resized: () => {
				options.watch.happened('resized')
			},
			screen: options.screen
		})
		this.waiting = waitingThumbs(this.canvas.element, signal)
	}

	covers() {
		this.phase = 'covered'
	}
	lifts() {
		this.phase = 'lifting'
		this.ran = true
	}
	plays() {
		this.phase = 'playing'
	}
}

// Opens the game and plays it until its graphics are lost.
const open = Effect.fnUntraced(function* (options: PlayOptions, page: Page) {
	const watch = options.watch
	page.covers()
	const run = yield* FiberSet.makeRuntime<HttpClient.HttpClient>()
	const lost = yield* Deferred.make<never, StretchError>()
	const compressed = yield* Deferred.make<boolean>()
	const backend = yield* createWorkerBackend(Deferred.await(compressed))
	yield* Effect.addFinalizer(() => Effect.sync(() => backend.destroy()))
	function figure(look: Look) {
		return Effect.map(backend.unpackFigure(look.pack), mesh => ({look, mesh}) satisfies FigureAsset)
	}
	options.opening.progress(0.08)
	// Everything is sent for at once, and waited for where it is needed.
	const motion = yield* Effect.forkScoped(part(() => import('./running.ts')))
	const hero = yield* Effect.forkScoped(figure(HERO_LOOK))
	const foe = yield* Effect.forkScoped(figure(FOE_LOOK))
	const slim = yield* Effect.forkScoped(part(() => import('#figure/slim.ts')))
	const brushes = yield* Effect.forkScoped(part(() => import('#paint/effects.ts')))

	watch.opens('graphics')
	const door = new Door(options.friends)
	yield* Effect.addFinalizer(() => door.closed)
	const paint = MutableRef.make(Option.none<Effects>())
	const engine = yield* createEngine(page.canvas.element, {
		effects: pass => {
			Option.map(paint.current, fx => fx.draw(pass))
		},
		mobile: page.phone,
		onCompile: (group, count, start, ms) => {
			watch.compiled(group, count, start, ms)
		},
		onDeviceLost: reason => {
			watch.happened(`graphics lost: ${reason}`)
			Deferred.doneUnsafe(lost, Effect.fail(new StretchError({cause: reason, message: `Graphics lost: ${reason}`})))
		},
		onProgram: ratio => {
			MutableRef.increment(SIGNS)
			watch.builds()
			options.opening.progress(0.1 + 0.56 * ratio)
		},
		onTimes: batch => {
			run(
				Effect.map(
					batch,
					Option.map(one => {
						watch.chip(one)
						door.chip(one)
					})
				)
			)
		},
		watch
	})
	yield* Effect.addFinalizer(() => Effect.sync(() => engine.destroy()))
	yield* Deferred.succeed(compressed, engine.device.features.has('texture-compression-astc'))

	watch.opens('land')
	options.opening.progress(0.68)
	const started = performance.now()
	const lagoon = yield* openLagoon(engine, () => {
		Deferred.doneUnsafe(lost, Effect.die('Terrain worker failed'))
	})
	yield* Effect.addFinalizer(() => Effect.sync(() => lagoon.landmark.destroy()))
	watch.unpacked('lagoon', performance.now() - started)
	options.onLand(() => lagoon.land)
	yield* Effect.gen(function* () {
		const program = yield* Fiber.join(brushes)
		const start = performance.now()
		paint.current = Option.some(yield* program.makeEffects(engine, lagoon))
		timed('effects', start)
	}).pipe(Effect.ignore({log: 'Warn', message: 'Effects failed to initialize'}), Effect.forkScoped)
	const distant = yield* pipe(
		slim,
		Fiber.join,
		Effect.flatMap(program => program.loadSlim(backend, engine.cast)),
		Effect.forkScoped
	)
	options.opening.progress(0.76)

	engine.cast.add(yield* Fiber.join(hero))
	watch.opens('player')
	options.opening.progress(0.82)
	document.body.classList.add('on')
	const moving = performance.now()
	const world = yield* (yield* Fiber.join(motion)).running({
		canvas: page.canvas.element,
		engine,
		land: lagoon.land,
		parcel: lagoon.terrain.vertices.buffer,
		rename: name => {
			Option.map(options.friends.current, session => {
				session.rename(name)
			})
		},
		roster: () => Option.flatMap(options.friends.current, session => session.roster()),
		run: effect => {
			run(effect)
		},
		screen: options.screen
	})
	door.bind({
		engine,
		face: yaw => {
			world.camera.face(yaw)
		},
		land: lagoon.land,
		measured: results => {
			watch.measured(results)
		},
		release: () => world.hands.release(),
		run: effect => {
			run(effect)
		},
		sheet: world.sheet.admin
	})
	timed('controls', moving)
	options.opening.progress(0.9)
	engine.cast.add(yield* Fiber.join(foe))
	yield* Fiber.join(distant)
	options.opening.progress(0.94)

	const uncovers = Effect.andThen(
		options.opening.finish,
		Effect.sync(() => {
			world.hands.adopt(page.waiting)
			page.plays()
			watch.plays()
			run(engine.cast.warm)
		})
	)
	// A device can die of its first picture, and hears of it only later. The loss ends this wait.
	const outlives = Effect.promise(() => engine.device.queue.onSubmittedWorkDone()).pipe(
		Effect.andThen(Effect.sleep('1 second')),
		Effect.andThen(Effect.sync(() => page.retries.works()))
	)
	// A page nobody looks at is not drawn: the wait for a seat begins with its first picture.
	watch.opens('unseen')
	yield* pictured
	watch.opens('seat')
	const pictures = new Pictures({
		calm: page.calm,
		canvas: page.canvas,
		door,
		engine,
		lagoon,
		lifts: () => {
			page.lifts()
			watch.opens('uncover')
			watch.gate('uncover')
			run(outlives)
			run(uncovers)
		},
		opening: options.opening,
		paint,
		phase: () => page.phase,
		run: effect => {
			run(effect)
		},
		wardrobe: new Wardrobe(
			lagoon.land.encounters,
			look =>
				Effect.map(figure(look), asset => {
					MutableRef.increment(SIGNS)
					engine.cast.add(asset)
				}),
			cause => {
				Deferred.doneUnsafe(lost, Effect.failCause(cause))
			}
		),
		watch,
		world
	})
	yield* Effect.addFinalizer(() =>
		Effect.sync(() => {
			pictures.stop()
		})
	)
	return yield* Deferred.await(lost)
})

export const playGame = Effect.fn('Stage.playGame')(function* (options: PlayOptions) {
	const page = new Page(options, yield* Effect.abortSignal)
	// An opening that shows no sign of life is begun anew, until the cover has lifted.
	const stalls = Effect.catchIf(
		Effect.suspend(() => standsStill('The opening', SIGNS, STILL * 2 ** page.retries.failures)),
		() => page.phase === 'playing',
		() => Effect.never
	)
	return yield* open(options, page).pipe(
		Effect.raceFirst(stalls),
		Effect.scoped,
		// Too many failures in a row end it, and the first opening ends at once where there is no WebGPU.
		Effect.catchCause(cause =>
			Effect.gen(function* () {
				const message = Cause.pretty(cause)
				const wait =
					!page.ran && Option.isSome(String.match(message, GPU_FATAL_RE)) ? Option.none<number>() : page.retries.next()
				if (Option.isNone(wait)) return yield* Effect.failCause(cause)
				yield* Effect.logWarning('Signal renderer restarting', message)
				options.watch.happened('begun anew')
				options.watch.counts('gate.retries')
				if (page.ran) {
					options.opening.recovering({full: false, line: false, lost: true})
				} else {
					options.opening.rest('ours')
					yield* options.renew
				}
				yield* Effect.sleep(Duration.millis(wait.value))
				// Nobody looks at a page that is not drawn, and its tries would be spent before anybody does.
				return yield* pictured
			})
		),
		Effect.forever
	)
})
