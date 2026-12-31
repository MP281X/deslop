// One picture after another, from the first wait for a seat until the graphics end. Each asks the hands, steps the fight,
// follows with the camera and the sound, and is drawn from what stands there then.
import {Array, Effect, Function, Number, Option, Predicate, Schema, String, pipe} from 'effect'
import type {MutableRef} from 'effect'

import type {Canvas} from './canvas.ts'
import type {Door} from './door.ts'
import type {OpeningScreen} from './opening.ts'
import type {FriendsSession, PlayFocus} from './play.ts'
import {crowdOf, deedsOf} from './player.ts'
import type {World} from './running.ts'
import {Step} from './steps.ts'
import type {Wardrobe} from './wardrobe.ts'
import type {Watch} from './watch.ts'

import {dyesOf} from '#figure/dyes.ts'
import type {Player} from '#hands/hands.ts'
import {shiftOf} from '#hands/subject.ts'
import type {Standing} from '#hands/subject.ts'
import type {Effects} from '#paint/effects.ts'
import {Accent} from '#render/accent.ts'
import type {CameraTuple, Engine, RenderStateOptions} from '#render/engine.ts'
import {hourOf} from '#render/hour.ts'
import type {openLagoon} from '#render/lagoon.ts'
import {Count} from '#render/meter.ts'
import type {WireEvent} from '#rules/frame.ts'
import {Vec} from '#rules/vector.ts'
import {CLEAR} from '#rules/weather.ts'
import {EMPTY_SOUND_STATS} from '#sound/lifecycle.ts'
import type {StretchError} from '#stretch/loader.ts'

// Milliseconds a server may take to seat him before the page says that it waits.
const SEATS = 4000
// Milliseconds without a picture after which the page was away.
const AWAY = 500
// What a page that was away still has to hear: warnings of an attack, and the end of an ink cut. The blows are over.
const LASTING = ['critend', 'red', 'white']

// The cover is there, lifts over the first picture, and is gone: from then on he plays.
export type Phase = typeof Phase.Type
const Phase = Schema.Literals(['covered', 'lifting', 'playing'])

export type PicturesOptions = {
	readonly calm: Pick<MediaQueryList, 'matches'>
	readonly canvas: Canvas
	readonly door: Door
	readonly engine: Engine
	readonly lagoon: Effect.Success<ReturnType<typeof openLagoon>>
	// The first whole picture is there.
	readonly lifts: () => void
	readonly opening: OpeningScreen
	readonly paint: MutableRef.MutableRef<Option.Option<Effects>>
	readonly phase: () => Phase
	readonly run: (effect: Effect.Effect<void>) => void
	readonly wardrobe: Wardrobe<StretchError>
	readonly watch: Watch
	readonly world: World
}

// What the fight says of this moment.
type Moment = {
	readonly dt: number
	readonly focus: PlayFocus
	readonly now: number
	readonly player: Option.Option<Player>
	readonly session: FriendsSession
	readonly standing: readonly Standing[]
}

// Seconds a picture stands for. A page that was away does not catch up.
function secondsOf(dt: number) {
	return Number.clamp(dt / 1000, {maximum: 0.05, minimum: 0.001})
}

function seated(standing: readonly Standing[]) {
	return Array.findFirst(standing, one => one.nth === 0)
}

export class Pictures {
	private readonly accent: Accent
	private readonly calm: PicturesOptions['calm']
	private readonly canvas: PicturesOptions['canvas']
	private readonly door: PicturesOptions['door']
	private readonly engine: PicturesOptions['engine']
	private readonly lagoon: PicturesOptions['lagoon']
	private readonly lifts: PicturesOptions['lifts']
	private readonly opening: PicturesOptions['opening']
	private readonly paint: PicturesOptions['paint']
	private readonly phase: PicturesOptions['phase']
	private readonly run: PicturesOptions['run']
	private readonly wardrobe: PicturesOptions['wardrobe']
	private readonly watch: PicturesOptions['watch']
	private readonly world: World
	private readonly started = performance.now()
	private asked = 0
	private last = performance.now()
	// What the next picture still has to show.
	private unseen = {away: false, events: Array.empty<WireEvent>(), seconds: 0}
	// The land for this view is not there yet, and the last picture stays.
	private streaming = false
	private cloth = 0
	private shown: {readonly ink: number; readonly standing: readonly Standing[]} = {ink: 0, standing: []}

	constructor(options: PicturesOptions) {
		this.calm = options.calm
		this.canvas = options.canvas
		this.door = options.door
		this.engine = options.engine
		this.lagoon = options.lagoon
		this.lifts = options.lifts
		this.opening = options.opening
		this.paint = options.paint
		this.phase = options.phase
		this.run = options.run
		this.wardrobe = options.wardrobe
		this.watch = options.watch
		this.world = options.world
		this.accent = new Accent(options.calm)
		this.watch.watches({
			counted: window => this.engine.meter.told(window),
			pictured: () => this.engine.meter.counts,
			scene: window => this.scene(window)
		})
		this.next()
	}

	stop() {
		cancelAnimationFrame(this.asked)
		this.watch.pauses()
	}

	private next() {
		this.asked = requestAnimationFrame(picture => {
			this.step(picture)
			this.next()
		})
	}

	private get playing() {
		return this.phase() === 'playing'
	}

	private step(picture: number) {
		if (this.isFull()) {
			this.watch.gate('full')
			this.watch.pauses()
			return
		}
		const now = performance.now()
		const dt = now - this.last
		this.last = now
		this.canvas.fit(now)
		if (this.playing) {
			this.canvas.sharpness.look(now, {
				drift: this.watch.yardstickDrift,
				gpuMs: this.watch.chipCost >= 0 ? this.watch.chipCost : this.watch.graphics
			})
		}
		this.watch.begin(now)
		this.door.watch(now)
		if (this.playing) {
			this.world.sheet.picture(this.world.hands.edges, now, dt, {
				device: this.world.hands.device,
				shown: this.watch.shown
			})
			this.world.hands.menuBottom = this.world.sheet.low
		}
		this.watch.mark(Step.Menu)
		this.turn(now, dt)
		this.watch.mark(Step.Input)
		const moment = Option.getOrUndefined(this.fight(now, dt, picture))
		if (Predicate.isUndefined(moment)) return
		const cam = this.follow(moment)
		// Only the picture is left out: the fight, the line, the camera and the sound went on.
		if (!this.watch.full && (this.streaming || !this.accent.hold(now, dt))) this.show(moment, cam)
		this.scout(moment.focus)
		const steps = moment.session.substeps()
		this.watch.substeps({cloth: this.cloth, replays: steps.replays, sim: steps.substeps})
		this.watch.end()
	}

	// Tells the cover how the line to the server is, and whether the world is full. Nobody plays alone while he waits.
	private isFull() {
		const session = Option.getOrUndefined(this.door.line)
		const full = session?.full() ?? false
		const waits = Option.isNone(seated(session?.standing() ?? []))
		this.opening.recovering({
			full,
			line: true,
			// The line broke in play, or the server has had no seat for him for too long.
			lost: this.playing ? (session?.lost() ?? false) : waits && performance.now() - this.started > SEATS
		})
		return full
	}

	// A millisecond of every picture goes to the land ahead, so that no step ever waits for it.
	private scout(focus: PlayFocus) {
		Option.map(this.lagoon.land.country, country => {
			const until = Number.increment(performance.now())
			const ahead = {more: true}
			while (ahead.more) ahead.more = country.scout(focus.x, focus.z) && performance.now() < until
		})
		this.watch.mark(Step.Land)
	}

	private turn(now: number, dt: number) {
		this.world.camera.track.turn(this.world.hands.tick(now, dt, this.world.camera.track.yaw))
		pipe(
			this.door.line,
			Option.flatMap(session => session.player()),
			Option.map(one => {
				if (this.phase() === 'covered') this.world.camera.face(one.me.yaw)
				this.world.camera.track.choose(one, secondsOf(dt))
			})
		)
		Option.map(this.door.gaze, yaw => {
			this.world.camera.track.reset(yaw)
		})
	}

	// The fight at this moment. None while the lobby has no seat for him or a body is on its way: the last picture stays.
	private fight(now: number, dt: number, picture: number) {
		const focus = Option.flatMap(this.door.line, line => line.tick(now, () => this.controls(), picture))
		this.watch.mark(Step.Simulation)
		const moment = pipe(
			Option.all({focus, session: this.door.line}),
			Option.map(one => ({...one, dt, now, player: one.session.player(), standing: one.session.standing()})),
			Option.filter(one => this.phase() !== 'covered' || Option.isSome(seated(one.standing)))
		)
		if (Option.isNone(moment)) {
			const reason = Option.map(this.door.line, session => session.waitReason())
			this.watch.gate(`seat:${Option.getOrElse(reason, Function.constant('connecting'))}`)
		}
		return Option.filter(moment, one => this.dressed(one))
	}

	private controls() {
		const track = this.world.camera.track
		return this.door.benchmark?.input() ?? this.world.hands.ask({lock: track.slot, yaw: track.yaw})
	}

	// Whether everybody in it has a body to be drawn with.
	private dressed(moment: Moment) {
		if (this.playing) this.world.atlas.picture(moment.standing, moment.dt)
		for (const task of this.wardrobe.asks(moment.standing)) {
			this.run(Effect.ignore(task, {log: 'Warn', message: 'Figure load failed'}))
		}
		const isReady = this.wardrobe.ready()
		if (!isReady) this.watch.gate('wardrobe')
		else if (this.playing) this.watch.gate('none')
		if (isReady) this.watch.mark(Step.Land)
		return isReady
	}

	private follow(moment: Moment) {
		const cam = this.world.camera.step(secondsOf(moment.dt), moment.player, {
			aspect: this.canvas.element.width / this.canvas.element.height,
			calm: this.calm.matches,
			standing: moment.standing
		})
		if (this.world.camera.ink > 0 || String.isNonEmpty(this.canvas.element.style.opacity)) {
			this.canvas.element.style.opacity = this.world.camera.ink > 0 ? `${1 - this.world.camera.ink}` : ''
		}
		if (this.world.hands.takeClick()) moment.session.dry()
		this.watch.mark(Step.Camera)
		const events = moment.session.events()
		this.watch.mark(Step.Events)
		moment.session.hear(events, moment.standing, {x: cam[0], y: cam[1], yaw: cam[3], z: cam[2]}, moment.focus)
		this.watch.mark(Step.Sound)
		Option.map(moment.player, one => {
			const deeds = deedsOf(events, one.me.slot)
			this.watch.counts('dashes', deeds.dashes)
			this.watch.counts('grapples', deeds.grapples)
			this.watch.counts('parries', deeds.parries)
		})
		this.unseen.away ||= moment.dt > AWAY
		this.unseen.events = Array.appendAll(this.unseen.events, events)
		this.unseen.seconds += secondsOf(moment.dt)
		this.cloth = 0
		return cam
	}

	private show(moment: Moment, cam: CameraTuple) {
		const events = this.unseen.away
			? Array.filter(this.unseen.events, event => Array.contains(LASTING, event.n))
			: this.unseen.events
		const slot = Option.match(moment.player, {onNone: Function.constant(0), onSome: one => one.me.slot})
		const cloak = pipe(
			seated(moment.standing),
			Option.flatMap(one => dyesOf(one.colour)),
			Option.getOrUndefined
		)
		const drawn = this.engine.draw({
			cam,
			landmark: this.lagoon.landmark,
			picture: () => this.figures(moment, cam, {events, slot}),
			sky: moment.focus.sky,
			state: {
				calm: this.calm.matches,
				...this.door.look,
				hero: [moment.focus.x, moment.focus.y, moment.focus.z, cloak?.main ?? 0],
				near: this.world.camera.near,
				punch: this.accent.punch(events, slot, moment.now),
				seals: Option.getOrUndefined(moment.session.roster())?.seals() ?? [],
				sink: this.world.sheet.sink
			},
			time: moment.now / 1000
		})
		this.streaming = !drawn
		if (!drawn) {
			if (this.phase() === 'covered') this.watch.gate('land')
			return
		}
		this.hand(moment)
		if (this.phase() === 'covered') this.lifts()
	}

	// The bodies, what the fight leaves on the ground and in the air, and the marks under his fingers. The engine asks for
	// them only once the land is there.
	private figures(
		moment: Moment,
		cam: CameraTuple,
		told: {readonly events: readonly WireEvent[]; readonly slot: number}
	) {
		const standing = moment.standing
		const seconds = Number.min(this.unseen.seconds, 0.1)
		const environment = this.lagoon.environment
		environment.step(moment.now / 1000, moment.focus, standing, told.events, {
			calm: this.calm.matches,
			resumed: this.unseen.away,
			wind: moment.focus.sky.wind
		})
		this.unseen = {away: false, events: [], seconds: 0}
		const eye = new Vec(cam[0], cam[1], cam[2])
		this.cloth = this.world.actors.show(standing, eye, seconds, {
			calm: this.calm.matches,
			environment,
			events: told.events,
			now: moment.now,
			session: this.door.line
		})
		this.watch.mark(Step.Figures)
		const colour: RenderStateOptions = Option.match(this.paint.current, {
			onNone: () => ({}),
			onSome: fx =>
				fx.update({
					calm: this.calm.matches,
					cam,
					environment,
					events: told.events,
					pose: nth => this.world.actors.pose(nth),
					seconds,
					slot: told.slot,
					standing,
					wall: environment.time
				})
		})
		this.watch.mark(Step.Effects)
		this.shown = {ink: 1 - (colour.style ?? 1), standing}
		return {
			colour: {...colour, cage: this.world.actors.cage},
			glass: (pass: GPURenderPassEncoder, view: Float32Array<ArrayBuffer>) => {
				this.door.shapes(this.world.hands.edges, view)
				this.world.hands.draw(pass, this.world.brushes, view, {
					at: moment.now,
					eye: {at: eye, pitch: this.world.camera.view.pitch, yaw: this.world.camera.view.yaw},
					lock: this.world.camera.track.slot,
					player: moment.player,
					seconds,
					standing,
					visible: Array.filter(
						standing,
						one =>
							one.nth === 0 ||
							(one.ink < 1 &&
								this.world.actors.drawn(one.nth) &&
								this.world.camera.view.seen(shiftOf(one).add(one.body.rig.chest.at)) &&
								!this.world.camera.sight.walled(one.body))
					)
				})
			}
		}
	}

	// The graphics chip has this picture's work, and says when it is done.
	private hand(moment: Moment) {
		const handed = this.watch.hands()
		const drawn = Array.countBy(moment.standing, one => this.world.actors.drawn(one.nth))
		this.engine.meter.add(Count.ActorsDrawn, drawn)
		this.engine.meter.add(Count.ActorsCulled, moment.standing.length - drawn)
		this.engine.meter.picture()
		this.watch.mark(Step.Encode)
		const complete = this.door.benchmark?.submit({
			figures: {...this.engine.meter.counts, ...this.watch.drawing},
			graphics: this.watch.graphics,
			memory: this.engine.meter.memory,
			sound: moment.session.soundStats({ends: false}),
			work: performance.now() - moment.now
		})
		this.run(
			Effect.andThen(
				Effect.promise(() => this.engine.device.queue.onSubmittedWorkDone()),
				Effect.sync(() => {
					this.watch.finishes(handed)
					complete?.(performance.now())
				})
			)
		)
	}

	// What the play looks like now, for whoever reads of it in Scope.
	private scene(window: {readonly ends: boolean}) {
		const session = Option.getOrUndefined(this.door.line)
		const hour = hourOf(session?.sky() ?? CLEAR)
		const audio = session?.soundStats(window) ?? EMPTY_SOUND_STATS
		return {
			connected: Predicate.isNotUndefined(session),
			...session?.network(window),
			device: this.world.hands.device,
			...crowdOf(this.shown.standing),
			'gpu.bufferMb': Number.round(this.engine.meter.buffers / 1e6, 1),
			'gpu.textureMb': Number.round(this.engine.meter.textures / 1e6, 1),
			height: this.canvas.element.height,
			ink: this.shown.ink,
			memory: Number.round((this.engine.meter.buffers + this.engine.meter.textures) / 1e6, 0),
			mode: this.door.mode,
			night: Number.round(hour.night, 2),
			rain: Number.round(hour.rain, 2),
			'render.pixels': this.canvas.element.width * this.canvas.element.height,
			'render.scale': this.canvas.sharpness.scale,
			'sound.created': audio.created,
			'sound.nodes': audio.nodes,
			'sound.peakNodes': audio.peakNodes,
			'sound.peakVoices': audio.peakVoices,
			'sound.voices': audio.voices,
			width: this.canvas.element.width
		}
	}
}
