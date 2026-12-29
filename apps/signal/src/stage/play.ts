// Piece 1 game loop: WebGPU renderer, stretch loader, local running rules and camera seam.
// Friends transport, fight sound, minds and blows arrive in Piece 2 (stage/friends.ts) after the first picture.
import {
	Array,
	Cache,
	Cause,
	Clock,
	Deferred,
	Duration,
	Effect,
	Exit,
	Fiber,
	FiberSet,
	Function,
	MutableRef,
	Number,
	Option,
	Predicate,
	String,
	Struct,
	pipe
} from 'effect'

import type {HttpClient} from 'effect/http'

import {Door} from './door.ts'
import type {OpeningScreen} from './opening.ts'
import {crowdOf, playerOf} from './player.ts'
import {part} from './renew.ts'
import {returning} from './return.ts'
import {Wardrobe} from './wardrobe.ts'
import {Step, timed} from './watch.ts'
import type {Watch} from './watch.ts'

import cityUrl from '#bin/lisbon.bin?url'
import {FOE_LOOK, HERO_LOOK} from '#figure/looks.ts'
import type {Look} from '#figure/looks.ts'
import {Arrival} from '#figure/settle.ts'
import type {Player} from '#hands/hands.ts'
import {shiftOf} from '#hands/subject.ts'
import type {Standing} from '#hands/subject.ts'
import {waitingThumbs} from '#hands/waiting.ts'
import type {AdminAction} from '#lobby/contract.ts'
import type {Sheet} from '#menu/sheet.ts'
import type {Effects} from '#paint/effects.ts'
import {createEngine} from '#render/engine.ts'
import type {Engine, RenderStateOptions} from '#render/engine.ts'
import type {FigureAsset} from '#render/figure.ts'
import {hourOf} from '#render/hour.ts'
import type {WireEvent} from '#rules/frame.ts'
import type {Land} from '#rules/land.ts'
import type {Manner} from '#rules/mind.ts'
import {Vec} from '#rules/vector.ts'
import {HZ} from '#rules/wire.ts'
import type {ActorInput} from '#rules/wire.ts'
import coastUrl from '#stretch/coast.png?url'
import farUrl from '#stretch/far.bin?url'
import formsUrl from '#stretch/forms.bin?url'
import inlandUrl from '#stretch/inland.png?url'
import lifeUrl from '#stretch/life.bin?url'
import townUrl from '#stretch/lisbon.bin?url'
import {StretchError, StretchLoader, createWorkerBackend, loadImage, loadParcel} from '#stretch/loader.ts'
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
import rifUrl from '#stretch/rif.png?url'
import sightUrl from '#stretch/sight.bin?url'
import {SIGNS, standsStill} from '#stretch/signs.ts'
import type {StretchSpec} from '#stretch/spec.ts'
import {formsOf} from '#stretch/town.ts'
import treesUrl from '#stretch/trees.bin?url'

// Milliseconds a server may take to seat him before the page says that it waits.
const SEATS = 4000
// Seconds the opening may show no sign of life before it is begun anew: a phone may build all its programs in one silent go. One that needs longer gets twice as long the next time.
const STILL = 60
const GPU_FATAL_RE = /WebGPU|adapter|shader-f16/iu

const DEFAULT_STRETCHES: readonly StretchSpec[] = [
	{builder: townUrl, from: -20, id: 'lisbon', recipe: {}, to: 104.5},
	{builder: lifeUrl, from: -20, id: 'lisbon-life', recipe: {}, to: 104.5},
	{builder: farUrl, from: -20, id: 'far', recipe: {country: 1}, to: 880},
	{builder: line98, from: 104.5, id: 'm98', recipe: {country: 1, sky: inlandUrl}, to: 160},
	{builder: line160, from: 160, id: 'm160', recipe: {country: 1, sky: inlandUrl}, to: 214},
	{builder: line214, from: 214, id: 'm214', recipe: {country: 1, sky: coastUrl}, to: 304},
	{builder: line304, from: 304, id: 'm304', recipe: {country: 1}, to: 394},
	{builder: line394, from: 394, id: 'm394', recipe: {country: 1, sky: rifUrl}, to: 484},
	{builder: line484, from: 484, id: 'm484', recipe: {country: 1, sky: rifUrl}, to: 560},
	{builder: line560, from: 560, id: 'm560', recipe: {country: 1}, to: 650},
	{builder: line650, from: 650, id: 'm650', recipe: {country: 1}, to: 740},
	{builder: line740, from: 740, id: 'm740', recipe: {country: 1}, to: 880}
]

export type FriendsSession = {
	readonly admin: () => boolean
	readonly adminAction: (action: AdminAction) => void
	readonly away: Float64Array
	readonly dry: () => void
	readonly foeCount: () => number
	readonly frame: (
		listener: {readonly x: number; readonly y: number; readonly yaw: number; readonly z: number},
		focus: {readonly seconds: number; readonly x: number; readonly y: number; readonly z: number},
		noise: Uint8Array
	) => readonly WireEvent[]
	readonly full: () => boolean
	// Sounds what was told, and what these bodies are doing.
	readonly hear: (
		told: readonly WireEvent[],
		standing: readonly Standing[],
		listener: {readonly x: number; readonly y: number; readonly yaw: number; readonly z: number},
		focus: {readonly seconds: number; readonly x: number; readonly y: number; readonly z: number},
		noise: Uint8Array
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
	// Gives up his place among friends, or asks for one again.
	readonly rest: (options: {readonly on: boolean}) => void
	readonly standing: () => readonly Standing[]
	readonly tick: (
		nowMs: number,
		readInput: (tick: number) => ActorInput,
		picture: number
	) => Option.Option<{
		// Of the server's clock.
		readonly seconds: number
		readonly x: number
		readonly y: number
		readonly z: number
	}>
	readonly undying: () => boolean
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

// Two neighbouring stretches can ask for the same skyline at once. Upload it
// once per device, not when entering Lisbon, and let a failed stretch retry.
const paintedLand = Effect.fnUntraced(function* (backend: WorkerBackend, engine: Engine) {
	const skies = yield* Cache.makeWith(
		Effect.fnUntraced(function* (url: string) {
			const image = yield* loadImage(url)
			const keys = pipe(
				DEFAULT_STRETCHES,
				Array.filter(spec => spec.recipe['sky'] === url),
				Array.map(Struct.get('id'))
			)
			engine.hillside(keys, image)
		}),
		{
			capacity: 3,
			timeToLive: Exit.match({
				onFailure: Function.constant(Duration.zero),
				onSuccess: Function.constant(Duration.infinity)
			})
		}
	)
	return {
		buildStretch(spec: StretchSpec) {
			const build = backend.buildStretch(spec)
			if (spec.recipe['country'] !== 1) return build
			const sky = spec.recipe['sky']
			const shaders = Effect.mapError(
				engine.country,
				cause => new StretchError({cause, message: 'Country shaders unavailable'})
			)
			return Effect.zipWith(
				build,
				Predicate.isString(sky) ? Effect.all([shaders, Cache.get(skies, sky)], {concurrency: 'unbounded'}) : shaders,
				Function.identity,
				{concurrent: true}
			)
		},
		destroy: backend.destroy
	}
})

function seaPlane(metres: number) {
	return (metres > 87 && metres < 140) || (metres > 224 && metres < 420) ? {plane: [0, 1, 0, 0] as const} : {}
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

	function syncSize() {
		const dpr = devicePixelRatio > 0 ? devicePixelRatio : 1
		const width = Number.max(1, Math.floor(options.screen.clientWidth * dpr))
		const height = Number.max(1, Math.floor(options.screen.clientHeight * dpr))
		if (canvas.width !== width || canvas.height !== height) {
			canvas.width = width
			canvas.height = height
			options.watch.happened('resized')
		}
	}

	addEventListener('resize', syncSize)
	syncSize()

	const bootFailures = MutableRef.make(0)
	const everRan = MutableRef.make(false)
	// From here on the pictures follow each other, and no longer the opening.
	const begun = MutableRef.make(false)

	// Retry up to 3 times on transient boot failure (lab/kept/85-loading/source/loader/patches.mjs),
	// fail immediately when WebGPU/shader-f16 is unavailable, and recover on device loss.
	return yield* Effect.gen(function* () {
		const forms = yield* pipe(loadParcel(formsUrl), Effect.map(formsOf), Effect.forkScoped)
		const runStretch = yield* FiberSet.makeRuntime<HttpClient.HttpClient>()
		const lost = yield* Deferred.make<string>()
		const resumes = Option.contains(returning(), true) || everRan.current
		const map = yield* pipe(
			Effect.all([part(() => import('./running.ts')), loadParcel(cityUrl)], {concurrency: 'unbounded'}),
			Effect.map(pair => {
				const located = pair[0].locate({bytes: pair[1]})
				options.onLand(located.another)
				return {located, motion: pair[0]}
			}),
			Effect.forkScoped
		)
		const models = yield* Fiber.join(forms)
		options.opening.progress(0.1)
		const compressed = yield* Deferred.make<boolean>()
		const backend: WorkerBackend = yield* createWorkerBackend(models, Deferred.await(compressed))
		yield* Effect.addFinalizer(() => Effect.sync(backend.destroy))
		const hero = yield* Effect.forkScoped(loadFigure(backend, HERO_LOOK))
		const sight = yield* Effect.forkScoped(loadParcel(sightUrl))
		const trees = yield* Effect.forkScoped(loadParcel(treesUrl))
		const foe = yield* Effect.forkScoped(loadFigure(backend, FOE_LOOK))
		const slim = yield* Effect.forkScoped(part(() => import('#figure/slim.ts')))
		const brushes = yield* Effect.forkScoped(part(() => import('#paint/effects.ts')))
		options.watch.opens('graphics')
		const door = new Door(options.friends)
		yield* Effect.addFinalizer(() => door.closed)
		const paint = MutableRef.make(Option.none<Effects>())
		const engine: Engine = yield* createEngine(canvas, {
			animate,
			effects: pass => {
				Option.map(paint.current, fx => fx.draw(pass))
			},
			models,
			onDeviceLost: reason => {
				options.watch.happened(`graphics lost: ${reason}`)
				Deferred.doneUnsafe(lost, Effect.succeed(reason))
			},
			onProgram: ratio => {
				MutableRef.increment(SIGNS)
				options.watch.builds()
				options.opening.progress(0.12 + 0.52 * ratio)
			},
			onTimes: times => {
				runStretch(
					Effect.map(
						times,
						Option.map(one => {
							options.watch.chip(one)
						})
					)
				)
			}
		})
		yield* Effect.addFinalizer(() => Effect.sync(engine.destroy))
		yield* Deferred.succeed(compressed, engine.device.features.has('texture-compression-astc'))
		options.watch.opens('land')
		options.opening.progress(0.68)
		const loader = new StretchLoader({
			ahead: 1,
			backend: yield* paintedLand(backend, engine),
			list: DEFAULT_STRETCHES,
			onPart: (id, workMs) => {
				options.watch.unpacked(id, workMs)
			},
			target: engine
		})
		// Finish the fighting shaders while the worker unpacks the first stretch, not during the first fight.
		const fight = yield* Effect.forkScoped(
			Effect.gen(function* () {
				const program = yield* Fiber.join(brushes)
				const location = yield* Fiber.join(map)
				const start = performance.now()
				const effects = yield* program.makeEffects(engine, location.located.city)
				yield* effects.grow
				timed('effects', start)
				return effects
			})
		)
		const distant = yield* pipe(
			slim,
			Fiber.join,
			Effect.flatMap(program => program.loadSlim(backend, engine.cast)),
			Effect.forkScoped
		)
		yield* loader.first(0)

		engine.cast.add(yield* Fiber.join(hero))
		options.watch.opens('player')
		options.opening.progress(0.78)

		document.body.classList.add('on')
		const spawn = yield* pipe(
			loader.extra('lisbon'),
			Option.flatMap(extra => Array.head(extra.line)),
			Effect.fromOption
		)
		const arrival = new Arrival({x: spawn[0], y: spawn[1], z: spawn[2]})
		const setup = yield* Fiber.join(map)
		engine.plant(yield* Fiber.join(trees), (x, z, y) => setup.located.city.floor(x, z, y))
		const moving = performance.now()
		const seen: {ink: number; metres: number; seconds: number; standing: readonly Standing[]} = {
			ink: 0,
			metres: 0,
			seconds: 0,
			standing: []
		}
		// Prepare every program, including the chalk and weather, before revealing the first picture.
		const world = yield* setup.motion.running({
			...setup.located,
			canvas,
			engine,
			rename: name => {
				Option.map(options.friends.current, session => {
					session.rename(name)
				})
			},
			run: effect => {
				runStretch(effect)
			},
			screen: options.screen,
			sight: yield* Fiber.join(sight)
		})
		door.bind({
			bytes: setup.located.bytes,
			engine,
			loader,
			measured: results => {
				options.watch.measured(results)
			},
			run: effect => {
				runStretch(effect)
			},
			seconds: () => seen.seconds,
			setScenery: world.setScenery
		})
		timed('controls', moving)
		options.opening.progress(0.85)
		const effects = yield* Fiber.join(fight)
		options.opening.progress(0.91)
		const street =
			!resumes && Math.hypot(setup.located.city.start.hero.x - spawn[0], setup.located.city.start.hero.z - spawn[2]) < 3
		document.body.classList.toggle('returning', !street)
		const reveal = yield* Deferred.make<void>()
		const uncovering = MutableRef.make(false)
		function uncover() {
			if (uncovering.current) return
			uncovering.current = true
			options.watch.opens('uncover')
			runStretch(Effect.andThen(options.opening.finish, Deferred.succeed(reveal, undefined)))
		}
		// Nobody is shown before the server has given him his colour. Later than this, the running world shows him.
		if (street) {
			Option.map(seated(door.line), one => {
				const first = arrival.first(canvas.width / Number.max(1, canvas.height), one.colour)
				engine.cast.write(0, HERO_LOOK, first.pose)
				engine.draw({
					cam: first.cam,
					seconds: 0,
					state: {gate: arrival.gate, hero: [...spawn, 0]},
					time: nowMs() / 1000
				})
				uncover()
			})
		} else {
			arrival.step(1)
		}

		// Do not show the running world until the whole cast is ready.
		engine.cast.add(yield* Fiber.join(foe))
		yield* Fiber.join(distant)
		paint.current = Option.some(effects)
		function readControlInput() {
			return world.hands.ask({lock: world.camera.track.slot, yaw: world.camera.track.yaw})
		}
		const wardrobe = new Wardrobe(setup.located.city.encounters, look =>
			Effect.map(loadFigure(backend, look), asset => engine.cast.add(asset))
		)
		const localStepOrigin = MutableRef.make(nowMs())

		const rafId = MutableRef.make(0)
		const lastMs = MutableRef.make(nowMs())
		const openingDone = MutableRef.make(false)
		const uncovered = MutableRef.make(false)
		const waited = nowMs()

		function playerHere() {
			return pipe(
				door.line,
				Option.flatMap(session => session.player()),
				Option.orElse(() => playerOf(world.localGame, 0))
			)
		}

		const sheet: Sheet = world.sheet
		const frame = {
			begin(frameStart: number, dt: number) {
				sheet.picture(world.hands.edges, frameStart, dt, {
					device: world.hands.device,
					first: options.watch.first,
					graphics: options.watch.graphics,
					memory: engine.stats.bytes / 1e6,
					shown: options.watch.shown
				})
				world.hands.menuBottom = sheet.low
				world.hands.menuCorner = sheet.corner
			},
			fade() {
				if (world.camera.ink === 0 && String.isEmpty(canvas.style.opacity)) return
				canvas.style.opacity = world.camera.ink > 0 ? (1 - world.camera.ink).toString() : ''
			},
			finish() {
				if (!openingDone.current) {
					openingDone.current = true

					everRan.current = true
					bootFailures.current = 0
					uncover()
					runStretch(
						Effect.andThen(
							Deferred.await(reveal),
							Effect.sync(() => {
								world.hands.adopt(waiting)
								uncovered.current = true
								options.watch.plays()
							})
						)
					)
				}
			},
			focus(frameStart: number, picture: number) {
				return pipe(
					door.line,
					Option.flatMap(session => session.tick(frameStart, readControlInput, picture)),
					Option.getOrElse(() => {
						const targetTick = Math.floor(((frameStart - localStepOrigin.current) * HZ) / 1000)
						const until = Number.min(targetTick, world.localGame.m.tick + 12)
						if (until < targetTick) localStepOrigin.current = frameStart - (until * 1000) / HZ
						while (world.localGame.m.tick < until) {
							// The lobby alone introduces attackers. No invisible local opponent while connecting.
							world.localGame.step([readControlInput()])
						}
						const actor = world.localGame.v[0]
						return {
							seconds: world.localGame.m.tick / HZ,
							x: actor?.x ?? 0,
							y: (actor?.y ?? 0) + (actor?.ride ?? 0),
							z: actor?.z ?? 0
						}
					})
				)
			},
			// Tells the cover how the line to the server is, and whether the world is full.
			land(focus: {readonly seconds: number; readonly x: number; readonly y: number; readonly z: number}) {
				if (door.inDevMap) {
					Array.forEach(wardrobe.asks(focus, seen.standing), task => {
						runStretch(Effect.ignore(task, {log: 'Warn', message: 'Figure load failed'}))
					})
					return Option.some(0)
				}
				const metres = world.city.road.line.metres(focus.x, focus.z)
				// On a long return hold the last complete picture until the land underfoot is uploaded.
				Array.forEach([...loader.plan(metres), ...wardrobe.asks(focus, seen.standing)], task => {
					runStretch(Effect.ignore(task, {log: 'Warn', message: 'Stretch load failed'}))
				})
				if (!loader.ready(metres) || !wardrobe.ready(focus)) {
					options.watch.happened('waiting for land')
					return Option.none<number>()
				}
				world.city.tick(Number.round(focus.seconds * HZ, 0))
				world.streets.sync()
				return Option.some(metres)
			},
			line() {
				const full = Option.exists(door.line, session => session.full())
				options.opening.recovering({
					full,
					line: true,
					// The line broke in play, or the server has had no seat for him for too long.
					lost: uncovered.current
						? Option.exists(door.line, session => session.lost())
						: Option.isNone(seated(door.line)) && nowMs() - waited > SEATS
				})
				return full
			}
		}
		options.watch.watches(window => {
			const hour = hourOf(seen.seconds)
			return {
				device: world.hands.device,
				...crowdOf(seen.standing),
				height: canvas.height,
				ink: seen.ink,
				loading: loader.busy(),
				memory: Number.round(engine.stats.bytes / 1e6, 0),
				metres: Number.round(seen.metres, 0),
				mode: door.mode,
				night: Number.round(hour.night, 2),
				...Option.match(door.line, {
					onNone: () => ({connected: false}),
					onSome: session => ({connected: true, ...session.network(window)})
				}),
				rain: Number.round(hour.rain, 2),
				width: canvas.width
			}
		})
		// What the next picture still has to show.
		const unseen: {events: readonly WireEvent[]; seconds: number} = {events: [], seconds: 0}
		function stepFrame(picture: number) {
			// Do not run a solo stand-in while the join stream waits for a seat.
			if (frame.line()) {
				options.watch.pauses()
				rafId.current = requestAnimationFrame(stepFrame)
				return
			}
			syncSize()
			const frameStart = nowMs()
			const dt = frameStart - lastMs.current
			lastMs.current = frameStart

			options.watch.begin(performance.now())
			door.watch(world.hands.edges)
			if (uncovered.current) frame.begin(frameStart, dt)
			options.watch.mark(Step.Menu)
			const turned = world.hands.tick(frameStart, dt)
			const seconds = Number.clamp(dt / 1000, {maximum: 0.05, minimum: 0.001})
			world.camera.track.turn(turned)
			Option.map(playerHere(), one => {
				world.camera.track.choose(one, seconds)
			})
			Option.map(door.gaze, yaw => {
				world.camera.track.reset(yaw)
			})

			options.watch.mark(Step.Input)
			const focus = frame.focus(frameStart, picture)
			options.watch.mark(Step.Simulation)

			// Do not aim at the temporary local player or lift the cover until the saved seat has arrived.
			if (!openingDone.current && Option.isNone(seated(door.line))) {
				rafId.current = requestAnimationFrame(stepFrame)
				return
			}
			const metres = Option.getOrUndefined(frame.land(focus))
			if (Predicate.isUndefined(metres)) {
				rafId.current = requestAnimationFrame(stepFrame)
				return
			}
			const aspect = canvas.width / Number.max(1, canvas.height)
			const player = playerHere()
			if (uncovered.current) arrival.step(seconds)
			const alone: readonly Standing[] = Array.map(
				Option.toArray(player),
				one =>
					({
						at: focus,
						body: one.me,
						colour: world.localGame.friends[0]?.colour ?? -1,
						down: false,
						ink: 0,
						left: 1,
						name: '',
						nth: 0
					}) satisfies Standing
			)
			const standing = pipe(
				door.line,
				Option.map(session => session.standing()),
				Option.filter(Array.isReadonlyArrayNonEmpty),
				Option.getOrElse(Function.constant(alone)),
				Array.filter(one => one.nth === 0 || arrival.gate < 0.06)
			)
			options.watch.mark(Step.Land)
			world.camera.length = door.length
			const actual = world.camera.step(seconds, player, aspect, standing)
			frame.fade()
			const cam = Option.match(player, {
				onNone: () => actual,
				onSome: one => arrival.lens(actual, one.me.rig.pelvis.at, aspect)
			})
			if (world.hands.takeClick()) Option.map(door.line, session => session.dry())
			options.watch.mark(Step.Camera)
			const events = Option.match(door.line, {
				onNone: () => [],
				onSome: session => session.frame({x: cam[0], y: cam[1], yaw: cam[3], z: cam[2]}, focus, engine.noise)
			})
			options.watch.mark(Step.Sound)
			unseen.events = Array.appendAll(unseen.events, events)
			unseen.seconds += seconds
			// Only the picture is left out: the fight, the line, the camera and the sound went on.
			if (options.watch.full) {
				sheet.spent(nowMs() - frameStart)
				rafId.current = requestAnimationFrame(stepFrame)
				options.watch.end()
				return
			}
			const happened = unseen.events
			const since = unseen.seconds
			unseen.events = []
			unseen.seconds = 0
			const eye = new Vec(cam[0], cam[1], cam[2])
			world.actors.show(standing, eye, since, arrival, {
				calm: calm.matches,
				events: happened,
				now: frameStart,
				session: door.line
			})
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
						clock: focus.seconds,
						events: happened,
						metres,
						pose: nth => world.actors.pose(nth),
						seconds: since,
						slot: Option.match(player, {onNone: Function.constant(0), onSome: one => one.me.slot}),
						standing,
						wall: frameStart / 1000
					})
			})
			options.watch.mark(Step.Effects)
			engine.draw({
				cam,
				glass: (pass, view) => {
					door.shapes(world.hands.edges, view)
					if (arrival.marks) {
						world.hands.draw(pass, world.brushes, view, {
							...scene,
							visible: Array.filter(scene.visible, one => one.nth === 0 || world.actors.drawn(one.nth))
						})
					}
				},
				...(door.inDevMap ? {} : seaPlane(metres)),
				seconds: focus.seconds,
				state: {
					...colour,
					cage: world.actors.cage,
					heavy: world.actors.heavy,
					...door.look,
					gate: arrival.gate,
					hero: [focus.x, focus.y, focus.z, world.camera.behind],
					near: world.camera.near,
					open: world.camera.sight.openings(since, calm.matches ? 60 : 11),
					sink: sheet.sink
				},
				time: frameStart / 1000
			})
			const handed = options.watch.hands()
			runStretch(
				Effect.andThen(
					Effect.promise(() => engine.device.queue.onSubmittedWorkDone()),
					Effect.sync(() => {
						options.watch.finishes(handed)
					})
				)
			)
			options.watch.mark(Step.Draw)
			frame.finish()
			seen.ink = 1 - (colour.style ?? 1)
			seen.metres = metres
			seen.seconds = focus.seconds
			seen.standing = standing
			const work = nowMs() - frameStart
			sheet.spent(work)
			door.spent({graphics: options.watch.graphics, work})
			options.watch.mark(Step.Menu)

			rafId.current = requestAnimationFrame(stepFrame)
			options.watch.end()
		}

		begun.current = true
		if (!uncovering.current) options.watch.opens('seat')
		rafId.current = requestAnimationFrame(stepFrame)

		yield* Effect.ensuring(
			Deferred.await(lost),
			Effect.sync(() => {
				cancelAnimationFrame(rafId.current)
				options.watch.pauses()
			})
		)
	}).pipe(
		Effect.raceFirst(
			Effect.catchIf(
				Effect.suspend(() => {
					begun.current = false
					return standsStill('The opening', SIGNS, STILL * 2 ** bootFailures.current)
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
			if (!everRan.current) {
				bootFailures.current = Number.increment(bootFailures.current)
				if (bootFailures.current > 3) return Effect.failCause(cause)
			}
			options.watch.happened('begun anew')
			if (!everRan.current) options.opening.rest(Option.some('ours'))
			return Effect.logWarning('Signal renderer restarting', message).pipe(
				Effect.andThen(everRan.current ? Effect.void : options.renew),
				Effect.andThen(Effect.sleep('200 millis'))
			)
		}),
		Effect.forever,
		Effect.ensuring(
			Effect.sync(() => {
				removeEventListener('resize', syncSize)
			})
		)
	)
})
