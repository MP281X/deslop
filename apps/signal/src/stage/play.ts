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
	Predicate,
	String,
	pipe
} from 'effect'

import type {HttpClient} from 'effect/http'

import {Door} from './door.ts'
import type {OpeningScreen} from './opening.ts'
import {crowdOf, deedsOf} from './player.ts'
import {part} from './renew.ts'
import {Retries} from './retries.ts'
import {Wardrobe} from './wardrobe.ts'
import {Step, timed} from './watch.ts'
import type {Watch} from './watch.ts'

import type {Atlas} from '#atlas/atlas.ts'
import {dyesOf} from '#figure/dyes.ts'
import {FOE_LOOK, HERO_LOOK} from '#figure/looks.ts'
import type {Look} from '#figure/looks.ts'
import type {Player} from '#hands/hands.ts'
import {shiftOf} from '#hands/subject.ts'
import type {Standing} from '#hands/subject.ts'
import {waitingThumbs} from '#hands/waiting.ts'
import type {Roster} from '#lobby/client.ts'
import type {AdminAction} from '#lobby/contract.ts'
import type {Sheet} from '#menu/sheet.ts'
import type {Effects} from '#paint/effects.ts'
import {Accent} from '#render/accent.ts'
import {createEngine} from '#render/engine.ts'
import type {Engine, RenderStateOptions} from '#render/engine.ts'
import type {FigureAsset} from '#render/figure.ts'
import {hourOf} from '#render/hour.ts'
import {openLagoon} from '#render/lagoon.ts'
import {Count} from '#render/meter.ts'
import type {WireEvent} from '#rules/frame.ts'
import type {Land} from '#rules/land.ts'
import {clamp} from '#rules/math.ts'
import type {Manner} from '#rules/mind.ts'
import {Vec} from '#rules/vector.ts'
import {CLEAR} from '#rules/weather.ts'
import type {Sky} from '#rules/weather.ts'
import type {ActorInput} from '#rules/wire.ts'
import {EMPTY_SOUND_STATS} from '#sound/lifecycle.ts'
import type {SoundStats} from '#sound/lifecycle.ts'
import {StretchError, createWorkerBackend} from '#stretch/loader.ts'
import type {WorkerBackend} from '#stretch/loader.ts'
import {SIGNS, pictured, standsStill} from '#stretch/signs.ts'

// Milliseconds a server may take to seat him before the page says that it waits.
const SEATS = 4000
// Seconds the opening may show no sign of life before it is begun anew. Doubles on retry.
const STILL = 30
// Mobile backing pixel budget (~1.65M px) so unfolded phones do not melt rendering 4.56M px.
const MAX_MOBILE_PIXELS = 1_650_000
const MIN_RENDER_SCALE = 0.7
const SCALE_STEP = 0.05
const GPU_FATAL_RE = /WebGPU|adapter/iu

// Pure backing-buffer size calculation: native full DPR on desktop, capped & adaptive pixel budget on mobile GPUs.
export function stepAdaptiveScale(options: {
	readonly coolStreak: number
	readonly drift: number
	readonly enabled: boolean
	readonly gpuMs: number
	readonly lastChangedAt: number
	readonly lastCheckedAt: number
	readonly now: number
	readonly scale: number
}) {
	if (!options.enabled || options.now - options.lastCheckedAt < 1500) {
		return {changed: false, coolStreak: options.coolStreak, lastCheckedAt: options.lastCheckedAt, scale: options.scale}
	}
	if (options.now - options.lastChangedAt < 3500) {
		return {changed: false, coolStreak: options.coolStreak, lastCheckedAt: options.now, scale: options.scale}
	}
	// The CPU yardstick can take less than one WebKit clock tick. Drift alone
	// must not keep reallocating cool render targets on a lightly loaded GPU.
	const cool = options.gpuMs >= 0 && options.gpuMs < 4.5
	if (options.gpuMs > 7.5 || (!cool && options.drift > 1.25)) {
		const next = pipe(options.scale - SCALE_STEP, Number.max(MIN_RENDER_SCALE), Number.round(2))
		return {changed: next !== options.scale, coolStreak: 0, lastCheckedAt: options.now, scale: next}
	}
	if (cool && options.drift < 1.1) {
		const streak = Number.increment(options.coolStreak)
		if (streak < 4) return {changed: false, coolStreak: streak, lastCheckedAt: options.now, scale: options.scale}
		const next = pipe(options.scale + SCALE_STEP, Number.min(1), Number.round(2))
		return {changed: next !== options.scale, coolStreak: 0, lastCheckedAt: options.now, scale: next}
	}
	return {changed: false, coolStreak: 0, lastCheckedAt: options.now, scale: options.scale}
}

export function computeCanvasSize(options: {
	readonly clientHeight: number
	readonly clientWidth: number
	readonly dpr: number
	readonly mobile: boolean
	readonly scale: number
}) {
	const safeDpr = options.dpr > 0 ? options.dpr : 1
	if (!options.mobile) {
		return {
			height: Number.max(1, Math.floor(options.clientHeight * safeDpr)),
			width: Number.max(1, Math.floor(options.clientWidth * safeDpr))
		}
	}
	const baseDpr = Number.min(safeDpr, 2)
	const rawW = Number.max(1, options.clientWidth * baseDpr)
	const rawH = Number.max(1, options.clientHeight * baseDpr)
	const factor =
		(rawW * rawH > MAX_MOBILE_PIXELS ? Math.sqrt(MAX_MOBILE_PIXELS / (rawW * rawH)) : 1) *
		clamp(options.scale, MIN_RENDER_SCALE, 1)
	return {height: Number.max(1, Math.floor(rawH * factor)), width: Number.max(1, Math.floor(rawW * factor))}
}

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

// Himself, once the server has a seat for him.
function seated(friends: Option.Option<FriendsSession>) {
	return Option.flatMap(friends, session => Array.findFirst(session.standing(), one => one.nth === 0))
}

function loadFigure(backend: WorkerBackend, look: Look) {
	return Effect.map(backend.unpackFigure(look.pack), mesh => ({look, mesh}) satisfies FigureAsset)
}

export const playGame = Effect.fnUntraced(function* (options: PlayOptions) {
	const clockService = yield* Clock.Clock
	function nowMs() {
		return Duration.toMillis(Duration.nanos(clockService.monotonicTimeNanosUnsafe()))
	}

	const canvas = document.createElement('canvas')
	canvas.tabIndex = 0
	options.screen.replaceChildren(canvas)
	const waiting = waitingThumbs(canvas, yield* Effect.abortSignal)

	const calm = matchMedia('(prefers-reduced-motion: reduce)')
	const accent = new Accent(calm)
	const isMobile = matchMedia('(pointer: coarse)').matches
	const renderScale = MutableRef.make(1)
	const pendingResize = MutableRef.make(
		Option.none<{readonly at: number; readonly height: number; readonly width: number}>()
	)

	function syncSize(mode: {readonly immediate: boolean}) {
		if (document.hidden || options.screen.clientWidth <= 0 || options.screen.clientHeight <= 0) return
		const desired = computeCanvasSize({
			clientHeight: options.screen.clientHeight,
			clientWidth: options.screen.clientWidth,
			dpr: devicePixelRatio * (isMobile ? 1 : renderScale.current),
			mobile: isMobile,
			scale: renderScale.current
		})
		if (canvas.width === desired.width && canvas.height === desired.height) {
			pendingResize.current = Option.none()
			return
		}
		if (mode.immediate || canvas.width <= 1 || canvas.height <= 1) {
			canvas.width = desired.width
			canvas.height = desired.height
			pendingResize.current = Option.none()
			if (!mode.immediate) options.watch.happened('resized')
			return
		}
		const now = nowMs()
		const current = Option.getOrUndefined(pendingResize.current)
		if (Predicate.isUndefined(current) || current.width !== desired.width || current.height !== desired.height) {
			pendingResize.current = Option.some({at: now, height: desired.height, width: desired.width})
			return
		}
		if (now - current.at >= 200) {
			canvas.width = desired.width
			canvas.height = desired.height
			pendingResize.current = Option.none()
			options.watch.happened('resized')
		}
	}

	function onWindowResize() {
		syncSize({immediate: false})
	}
	addEventListener('resize', onWindowResize)
	syncSize({immediate: true})

	const retries = new Retries()
	const everRan = MutableRef.make(false)
	// True ONLY once the cover has actually lifted (never disabled before seat/land/wardrobe gates).
	const begun = MutableRef.make(false)

	// However it ends, a lost graphics device included, it is begun anew until too many in a row brought no picture.
	// The first opening fails at once where there is no WebGPU.
	return yield* Effect.gen(function* () {
		const run = yield* FiberSet.makeRuntime<HttpClient.HttpClient>()
		const lost = yield* Deferred.make<string, StretchError>()
		const motion = yield* Effect.forkScoped(part(() => import('./running.ts')))
		options.opening.progress(0.08)
		const compressed = yield* Deferred.make<boolean>()
		const backend: WorkerBackend = yield* createWorkerBackend(Deferred.await(compressed))
		yield* Effect.addFinalizer(() => Effect.sync(backend.destroy))
		const hero = yield* Effect.forkScoped(loadFigure(backend, HERO_LOOK))
		const foe = yield* Effect.forkScoped(loadFigure(backend, FOE_LOOK))
		const slim = yield* Effect.forkScoped(part(() => import('#figure/slim.ts')))
		const brushes = yield* Effect.forkScoped(part(() => import('#paint/effects.ts')))
		options.watch.opens('graphics')
		const door = new Door(options.friends)
		yield* Effect.addFinalizer(() => door.closed)
		const paint = MutableRef.make(Option.none<Effects>())
		const engine: Engine = yield* createEngine(canvas, {
			effects: pass => {
				Option.map(paint.current, fx => fx.draw(pass))
			},
			mobile: isMobile,
			onCompile: (group, count, start, ms) => {
				options.watch.compiled(group, count, start, ms)
			},
			onDeviceLost: reason => {
				options.watch.happened(`graphics lost: ${reason}`)
				Deferred.doneUnsafe(lost, Effect.succeed(reason))
			},
			onProgram: ratio => {
				MutableRef.increment(SIGNS)
				options.watch.builds()
				options.opening.progress(0.1 + 0.56 * ratio)
			},
			onTimes: batch => {
				run(
					Effect.map(
						batch,
						Option.map(one => {
							options.watch.chip(one)
							door.chip(one)
						})
					)
				)
			},
			watch: options.watch
		})
		yield* Effect.addFinalizer(() => Effect.sync(engine.destroy))
		yield* Deferred.succeed(compressed, engine.device.features.has('texture-compression-astc'))
		options.watch.opens('land')
		options.opening.progress(0.68)
		const started = performance.now()
		const lagoon = yield* openLagoon(engine, () => {
			Deferred.doneUnsafe(lost, Effect.die('Terrain worker failed'))
		})
		yield* Effect.addFinalizer(() => Effect.sync(lagoon.landmark.destroy))
		options.watch.unpacked('lagoon', performance.now() - started)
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
		options.watch.opens('player')
		options.opening.progress(0.82)

		document.body.classList.add('on')
		const moving = performance.now()
		const seen: {ink: number; standing: readonly Standing[]} = {ink: 0, standing: []}
		const world = yield* (yield* Fiber.join(motion)).running({
			canvas,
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
				options.watch.measured(results)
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

		const wardrobe = new Wardrobe(
			lagoon.land.encounters,
			look =>
				Effect.map(loadFigure(backend, look), asset => {
					MutableRef.increment(SIGNS)
					engine.cast.add(asset)
				}),
			cause => {
				Deferred.doneUnsafe(lost, Effect.failCause(cause))
			}
		)
		const rafId = MutableRef.make(0)
		const lastMs = MutableRef.make(nowMs())
		const openingDone = MutableRef.make(false)
		const uncovered = MutableRef.make(false)
		const seat = {since: 0}
		const inkWindow = {frames: 0, since: 0}
		const scaleState = {coolStreak: 0, lastChangedAt: 0, lastCheckedAt: 0}

		function playerHere() {
			return Option.flatMap(door.line, session => session.player())
		}
		const sheet: Sheet = world.sheet
		const atlas: Atlas = world.atlas
		// What the next picture still has to show.
		const unseen: {events: readonly WireEvent[]; seconds: number} = {events: [], seconds: 0}
		const environment = lagoon.environment
		const visibility = {resumed: false, streaming: false}
		document.addEventListener(
			'visibilitychange',
			() => {
				visibility.resumed = true
			},
			{signal: yield* Effect.abortSignal}
		)
		const frame = {
			adaptScale(frameStart: number) {
				const adjusted = stepAdaptiveScale({
					coolStreak: scaleState.coolStreak,
					drift: options.watch.yardstickDrift,
					enabled: isMobile && uncovered.current,
					gpuMs: options.watch.chipCost >= 0 ? options.watch.chipCost : options.watch.graphics,
					lastChangedAt: scaleState.lastChangedAt,
					lastCheckedAt: scaleState.lastCheckedAt,
					now: frameStart,
					scale: renderScale.current
				})
				scaleState.coolStreak = adjusted.coolStreak
				scaleState.lastCheckedAt = adjusted.lastCheckedAt
				if (adjusted.changed) {
					renderScale.current = adjusted.scale
					scaleState.lastChangedAt = frameStart
					syncSize({immediate: false})
				}
			},
			begin(frameStart: number, dt: number) {
				sheet.picture(world.hands.edges, frameStart, dt, {device: world.hands.device, shown: options.watch.shown})
				world.hands.menuBottom = sheet.low
			},
			fade() {
				if (world.camera.ink === 0 && String.isEmpty(canvas.style.opacity)) return
				canvas.style.opacity = world.camera.ink > 0 ? (1 - world.camera.ink).toString() : ''
			},
			finish() {
				if (!openingDone.current) {
					openingDone.current = true
					everRan.current = true
					options.watch.opens('uncover')
					options.watch.gate('uncover')
					// A device can die of its first picture, and hears of it only later. The loss ends this wait.
					run(
						Effect.promise(() => engine.device.queue.onSubmittedWorkDone()).pipe(
							Effect.andThen(Effect.sleep('1 second')),
							Effect.andThen(Effect.sync(() => retries.pictured()))
						)
					)
					run(
						Effect.andThen(
							options.opening.finish,
							Effect.sync(() => {
								world.hands.adopt(waiting)
								uncovered.current = true
								begun.current = true
								options.watch.plays()
								run(engine.cast.warm)
							})
						)
					)
				}
			},
			focus(frameStart: number, picture: number) {
				const session = Option.getOrUndefined(door.line)
				if (Predicate.isUndefined(session)) return
				return Option.getOrUndefined(
					session.tick(
						frameStart,
						() =>
							door.benchmark?.input() ?? world.hands.ask({lock: world.camera.track.slot, yaw: world.camera.track.yaw}),
						picture
					)
				)
			},
			// Tells the cover how the line to the server is, and whether the world is full.
			hear(
				rawStanding: readonly Standing[],
				cam: readonly [number, number, number, number, number, number],
				focus: PlayFocus
			) {
				const events = Option.match(door.line, {
					onNone: () => Array.empty<WireEvent>(),
					onSome: session => session.events()
				})
				options.watch.mark(Step.Events)
				Option.map(door.line, session => {
					session.hear(events, rawStanding, {x: cam[0], y: cam[1], yaw: cam[3], z: cam[2]}, focus)
				})
				options.watch.mark(Step.Sound)
				return events
			},
			// Do not replay a hidden tab's impacts on return. Keep the attack
			// warnings and the end of an ink cut, which change persistent state.
			history(dt: number) {
				const resumed = visibility.resumed || dt > 500
				return {
					events: resumed
						? Array.filter(unseen.events, event => event.n === 'white' || event.n === 'red' || event.n === 'critend')
						: unseen.events,
					resumed,
					seconds: Number.min(unseen.seconds, 0.1)
				}
			},
			hold(now: number, dt: number) {
				return options.watch.full || (!visibility.streaming && accent.hold(now, dt))
			},
			line() {
				const full = Option.exists(door.line, session => session.full())
				options.opening.recovering({
					full,
					line: true,
					// The line broke in play, or the server has had no seat for him for too long.
					lost: uncovered.current
						? Option.exists(door.line, session => session.lost())
						: Option.isNone(seated(door.line)) && nowMs() - seat.since > SEATS
				})
				return full
			},
			readClick() {
				if (world.hands.takeClick()) Option.map(door.line, session => session.dry())
			},
			scaleInk(frameStart: number, dt: number) {
				// Keep desktop native unless sustained graphite work misses the playing floor.
				// Discard samples from loading and suspended tabs.
				if (!uncovered.current || door.look.style !== 0 || dt > 250) {
					renderScale.current = 1
					inkWindow.frames = 0
					inkWindow.since = frameStart
				} else {
					inkWindow.frames += 1
					const elapsed = frameStart - inkWindow.since
					if (elapsed >= 1000) {
						const rate = (1000 * inkWindow.frames) / elapsed
						if (rate < 30) renderScale.current = Number.max(MIN_RENDER_SCALE, renderScale.current * 0.85)
						else if (rate > 52) renderScale.current = Number.min(1, renderScale.current + SCALE_STEP)
						inkWindow.frames = 0
						inkWindow.since = frameStart
					}
				}
			},
			stream() {
				visibility.streaming = true
				if (!openingDone.current) options.watch.gate('land')
			}
		}
		options.watch.watches({
			counted: window => engine.meter.told(window),
			pictured: () => engine.meter.counts,
			scene: window => {
				const hour = hourOf(
					Option.match(door.line, {onNone: Function.constant(CLEAR), onSome: session => session.sky()})
				)
				const audio = Option.match(door.line, {
					onNone: Function.constant(EMPTY_SOUND_STATS),
					onSome: session => session.soundStats(window)
				})
				return {
					device: world.hands.device,
					...crowdOf(seen.standing),
					'gpu.bufferMb': Number.round(engine.meter.buffers / 1e6, 1),
					'gpu.textureMb': Number.round(engine.meter.textures / 1e6, 1),
					height: canvas.height,
					ink: seen.ink,
					memory: Number.round((engine.meter.buffers + engine.meter.textures) / 1e6, 0),
					mode: door.mode,
					night: Number.round(hour.night, 2),
					...Option.match(door.line, {
						onNone: () => ({connected: false}),
						onSome: session => ({connected: true, ...session.network(window)})
					}),
					rain: Number.round(hour.rain, 2),
					'render.pixels': canvas.width * canvas.height,
					'render.scale': Number.round(renderScale.current, 2),
					'sound.created': audio.created,
					'sound.nodes': audio.nodes,
					'sound.peakNodes': audio.peakNodes,
					'sound.peakVoices': audio.peakVoices,
					'sound.voices': audio.voices,
					width: canvas.width
				}
			}
		})
		function stepFrame(picture: number) {
			// Do not run a solo stand-in while the join stream waits for a seat.
			if (frame.line()) {
				options.watch.gate('full')
				options.watch.pauses()
				rafId.current = requestAnimationFrame(stepFrame)
				return
			}
			syncSize({immediate: false})
			const frameStart = nowMs()
			const dt = frameStart - lastMs.current
			lastMs.current = frameStart
			frame.adaptScale(frameStart)

			options.watch.begin(performance.now())
			door.watch(frameStart)
			if (uncovered.current) frame.begin(frameStart, dt)
			options.watch.mark(Step.Menu)
			const turned = world.hands.tick(frameStart, dt, world.camera.track.yaw)
			const seconds = Number.clamp(dt / 1000, {maximum: 0.05, minimum: 0.001})
			world.camera.track.turn(turned)
			Option.map(playerHere(), one => {
				if (!openingDone.current) world.camera.face(one.me.yaw)
				world.camera.track.choose(one, seconds)
			})
			Option.map(door.gaze, yaw => {
				world.camera.track.reset(yaw)
			})

			options.watch.mark(Step.Input)
			const focus = frame.focus(frameStart, picture)
			const simCounts = Option.match(door.line, {
				onNone: () => ({replays: 0, substeps: 0}),
				onSome: session => session.substeps()
			})
			options.watch.mark(Step.Simulation)

			// Hold the last picture until the lobby has our seat.
			if (Predicate.isUndefined(focus) || (!openingDone.current && Option.isNone(seated(door.line)))) {
				const reason = Option.match(door.line, {
					onNone: Function.constant('seat:connecting'),
					onSome: session => `seat:${session.waitReason()}`
				})
				options.watch.gate(reason)
				rafId.current = requestAnimationFrame(stepFrame)
				return
			}
			const standing = Option.match(door.line, {
				onNone: () => Array.empty<Standing>(),
				onSome: session => session.standing()
			})
			if (uncovered.current) atlas.picture(standing, dt)
			Array.forEach(wardrobe.asks(standing), task => {
				run(Effect.ignore(task, {log: 'Warn', message: 'Figure load failed'}))
			})
			if (!wardrobe.ready()) {
				options.watch.gate('wardrobe')
				rafId.current = requestAnimationFrame(stepFrame)
				return
			}
			if (uncovered.current) options.watch.gate('none')
			const aspect = canvas.width / Number.max(1, canvas.height)
			const player = playerHere()
			options.watch.mark(Step.Land)
			const cam = world.camera.step(seconds, player, aspect, standing, {calm: calm.matches})
			frame.fade()
			frame.readClick()
			options.watch.mark(Step.Camera)
			const events = frame.hear(standing, cam, focus)
			Option.map(player, one => {
				const deeds = deedsOf(events, one.me.slot)
				options.watch.counts('dashes', deeds.dashes)
				options.watch.counts('grapples', deeds.grapples)
				options.watch.counts('parries', deeds.parries)
			})
			unseen.events = Array.appendAll(unseen.events, events)
			unseen.seconds += seconds
			// Only the picture is left out: the fight, the line, the camera and the sound went on.
			if (frame.hold(frameStart, dt)) {
				options.watch.substeps({cloth: 0, replays: simCounts.replays, sim: simCounts.substeps})
				rafId.current = requestAnimationFrame(stepFrame)
				options.watch.end()
				return
			}
			const batch = frame.history(dt)
			const happened: readonly WireEvent[] = batch.events
			const since: number = batch.seconds
			const slot = Option.match(player, {onNone: Function.constant(0), onSome: one => one.me.slot})
			const punch = accent.punch(happened, slot, frameStart)
			const cloak = pipe(
				standing,
				Array.findFirst(one => one.nth === 0),
				Option.flatMap(one => dyesOf(one.colour)),
				Option.getOrUndefined
			)
			if (
				!engine.draw({
					cam,
					landmark: lagoon.landmark,
					picture: () => {
						visibility.resumed = document.hidden
						visibility.streaming = false
						unseen.events = []
						unseen.seconds = 0
						environment.step(frameStart / 1000, focus, standing, happened, {
							calm: calm.matches,
							resumed: batch.resumed,
							wind: focus.sky.wind
						})
						const eye = new Vec(cam[0], cam[1], cam[2])
						const clothSubsteps = world.actors.show(standing, eye, since, {
							calm: calm.matches,
							environment,
							events: happened,
							now: frameStart,
							session: door.line
						})
						options.watch.substeps({cloth: clothSubsteps, replays: simCounts.replays, sim: simCounts.substeps})
						options.watch.mark(Step.Figures)
						const scene = {
							at: frameStart,
							eye: {at: eye, pitch: world.camera.view.pitch, yaw: world.camera.view.yaw},
							lock: world.camera.track.slot,
							player,
							seconds: since,

							standing,
							visible: Array.filter(
								standing,
								one =>
									one.nth === 0 ||
									(one.ink < 1 &&
										world.camera.view.seen(shiftOf(one).add(one.body.rig.chest.at)) &&
										!world.camera.sight.walled(one.body))
							)
						}

						const colour: RenderStateOptions = Option.match(paint.current, {
							onNone: () => ({}),
							onSome: fx =>
								fx.update({
									aspect,
									calm: calm.matches,
									cam,
									environment,
									events: happened,
									pose: nth => world.actors.pose(nth),
									seconds: since,
									slot,
									standing,
									wall: environment.time
								})
						})
						options.watch.mark(Step.Effects)
						seen.ink = 1 - (colour.style ?? 1)
						return {
							colour: {...colour, cage: world.actors.cage},
							glass: (pass, view) => {
								door.shapes(world.hands.edges, view)
								world.hands.draw(pass, world.brushes, view, {
									...scene,
									visible: Array.filter(scene.visible, one => one.nth === 0 || world.actors.drawn(one.nth))
								})
							}
						}
					},
					sky: focus.sky,
					state: {
						calm: calm.matches,
						...door.look,
						hero: [focus.x, focus.y, focus.z, cloak?.main ?? 0],
						near: world.camera.near,
						punch,
						seals: Option.getOrUndefined(Option.flatMap(door.line, session => session.roster()))?.seals() ?? [],
						sink: sheet.sink
					},
					time: frameStart / 1000
				})
			) {
				// Keep the cover (or last complete picture) while the new view streams.
				// Do not consume the hit flash or advance cloth without a picture.
				frame.stream()
				options.watch.substeps({cloth: 0, replays: simCounts.replays, sim: simCounts.substeps})

				rafId.current = requestAnimationFrame(stepFrame)
				options.watch.end()
				return
			}
			const handed = options.watch.hands()
			const submitted = Array.countBy(standing, one => world.actors.drawn(one.nth))
			engine.meter.add(Count.ActorsDrawn, submitted)
			engine.meter.add(Count.ActorsCulled, standing.length - submitted)
			engine.meter.picture()
			options.watch.mark(Step.Encode)
			frame.finish()
			if (!isMobile) frame.scaleInk(frameStart, dt)

			seen.standing = standing
			const complete = door.benchmark?.submit({
				figures: {...engine.meter.counts, ...options.watch.drawing},
				graphics: options.watch.graphics,
				memory: engine.meter.memory,
				sound: Option.match(door.line, {
					onNone: Function.constant(EMPTY_SOUND_STATS),
					onSome: session => session.soundStats({ends: false})
				}),
				work: nowMs() - frameStart
			})
			run(
				Effect.andThen(
					Effect.promise(() => engine.device.queue.onSubmittedWorkDone()),
					Effect.sync(() => {
						options.watch.finishes(handed)
						complete?.(nowMs())
					})
				)
			)
			options.watch.mark(Step.Menu)
			// A millisecond of every frame goes to the land ahead, so that no step ever waits for it.
			Option.map(lagoon.land.country, country => {
				const until = Number.increment(performance.now())
				const ahead = {more: true}
				while (ahead.more) ahead.more = country.scout(focus.x, focus.z) && performance.now() < until
			})
			options.watch.mark(Step.Land)

			rafId.current = requestAnimationFrame(stepFrame)
			options.watch.end()
		}

		// Keep the opening watchdog armed across seat, land, wardrobe and uncover gates until the cover actually lifts!
		// A page nobody looks at is not drawn: the wait for a seat begins with its first picture.
		options.watch.opens('unseen')
		rafId.current = requestAnimationFrame(picture => {
			options.watch.opens('seat')
			seat.since = nowMs()
			stepFrame(picture)
		})

		return yield* pipe(
			Deferred.await(lost),
			Effect.flatMap(reason => Effect.fail(new StretchError({cause: reason, message: `Graphics lost: ${reason}`}))),
			Effect.ensuring(
				Effect.sync(() => {
					cancelAnimationFrame(rafId.current)
					options.watch.pauses()
				})
			)
		)
	}).pipe(
		Effect.raceFirst(
			Effect.catchIf(
				Effect.suspend(() => {
					begun.current = false
					return standsStill('The opening', SIGNS, STILL * 2 ** retries.failures)
				}),
				() => begun.current,
				() => Effect.never
			)
		),
		Effect.scoped,
		Effect.ensuring(
			Effect.sync(() => {
				if (everRan.current) options.opening.recovering({full: false, line: false, lost: true})
			})
		),
		Effect.catchCause(cause => {
			const message = Cause.pretty(cause)
			if (!everRan.current && Option.isSome(String.match(message, GPU_FATAL_RE))) {
				return Effect.failCause(cause)
			}
			const wait = Option.getOrUndefined(retries.next())
			if (Predicate.isUndefined(wait)) return Effect.failCause(cause)
			options.watch.happened('begun anew')
			options.watch.counts('gate.retries')
			if (!everRan.current) options.opening.rest(Option.some('ours'))
			return Effect.logWarning('Signal renderer restarting', message).pipe(
				Effect.andThen(everRan.current ? Effect.void : options.renew),
				Effect.andThen(Effect.sleep(Duration.millis(wait))),
				// Nobody looks at a page that is not drawn, and its tries would be spent before anybody does.
				Effect.andThen(pictured)
			)
		}),
		Effect.forever,
		Effect.ensuring(
			Effect.sync(() => {
				removeEventListener('resize', onWindowResize)
			})
		)
	)
})
