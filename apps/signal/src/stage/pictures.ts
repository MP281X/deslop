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
import {Count} from '#render/meter.ts'
import type {openScenery} from '#render/scenery.ts'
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
	readonly lagoon: Effect.Success<ReturnType<typeof openScenery>>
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
	// Those only seen from afar.
	readonly folk: readonly Standing[]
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
	private readonly on: PicturesOptions
	private readonly accent: Accent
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
		this.on = options
		this.accent = new Accent(options.calm)
		this.on.watch.watches({
			counted: window => this.on.engine.meter.told(window),
			pictured: () => this.on.engine.meter.counts,
			scene: window => this.scene(window)
		})
		this.next()
	}

	stop() {
		cancelAnimationFrame(this.asked)
		this.on.watch.pauses()
	}

	private next() {
		this.asked = requestAnimationFrame(picture => {
			this.step(picture)
			this.next()
		})
	}

	private get playing() {
		return this.on.phase() === 'playing'
	}

	private step(picture: number) {
		if (this.isFull()) {
			this.on.watch.gate('full')
			this.on.watch.pauses()
			return
		}
		const now = performance.now()
		const dt = now - this.last
		this.last = now
		this.on.canvas.fit(now)
		if (this.playing) {
			this.on.canvas.sharpness.look(now, {
				drift: this.on.watch.yardstick.drift,
				gpuMs: this.on.watch.load.chipCost >= 0 ? this.on.watch.load.chipCost : this.on.watch.load.graphics
			})
		}
		this.on.watch.begin(now)
		this.on.door.watch(now)
		if (this.playing) {
			this.on.world.sheet.picture(this.on.world.hands.edges, now, dt, {
				device: this.on.world.hands.device,
				shown: this.on.watch.load.shown
			})
			this.on.world.hands.menuBottom = this.on.world.sheet.low
		}
		this.on.watch.mark(Step.Menu)
		this.turn(now, dt)
		this.on.watch.mark(Step.Input)
		const moment = Option.getOrUndefined(this.fight(now, dt, picture))
		if (Predicate.isUndefined(moment)) return
		const cam = this.follow(moment)
		// Only the picture is left out: the fight, the line, the camera and the sound went on.
		if (!this.on.watch.load.full && (this.streaming || !this.accent.hold(now, dt))) this.show(moment, cam)
		this.scout(moment.focus)
		const steps = moment.session.substeps()
		this.on.watch.substeps({cloth: this.cloth, replays: steps.replays, sim: steps.substeps})
		this.on.watch.end()
	}

	// Tells the cover how the line to the server is, and whether the world is full. Nobody plays alone while he waits.
	private isFull() {
		const session = Option.getOrUndefined(this.on.door.line)
		const full = session?.full() ?? false
		const waits = Option.isNone(seated(session?.standing() ?? []))
		this.on.opening.recovering({
			full,
			line: true,
			// The line broke in play, or the server has had no seat for him for too long.
			lost: this.playing ? (session?.lost() ?? false) : waits && performance.now() - this.started > SEATS
		})
		return full
	}

	// A millisecond of every picture goes to the land ahead, so that no step ever waits for it.
	private scout(focus: PlayFocus) {
		Option.map(this.on.lagoon.land.country, country => {
			const until = Number.increment(performance.now())
			const ahead = {more: true}
			while (ahead.more) ahead.more = country.scout(focus.x, focus.z) && performance.now() < until
		})
		this.on.watch.mark(Step.Land)
	}

	private turn(now: number, dt: number) {
		this.on.world.camera.track.turn(this.on.world.hands.tick(now, dt, this.on.world.camera.track.yaw))
		pipe(
			this.on.door.line,
			Option.flatMap(session => session.player()),
			Option.map(one => {
				if (this.on.phase() === 'covered') this.on.world.camera.face(one.me.yaw)
				this.on.world.camera.track.choose(one, secondsOf(dt))
			})
		)
		Option.map(this.on.door.gaze, yaw => {
			this.on.world.camera.track.reset(yaw)
		})
	}

	// The fight at this moment. None while the lobby has no seat for him or a body is on its way: the last picture stays.
	private fight(now: number, dt: number, picture: number) {
		const focus = Option.flatMap(this.on.door.line, line => line.tick(now, () => this.controls(), picture))
		this.on.watch.mark(Step.Simulation)
		const moment = pipe(
			Option.all({focus, session: this.on.door.line}),
			Option.map(one => ({
				...one,
				dt,
				folk: one.session.folk(one.focus),
				now,
				player: one.session.player(),
				standing: one.session.standing()
			})),
			Option.filter(one => this.on.phase() !== 'covered' || Option.isSome(seated(one.standing)))
		)
		if (Option.isNone(moment)) {
			const reason = Option.map(this.on.door.line, session => session.waitReason())
			this.on.watch.gate(`seat:${Option.getOrElse(reason, Function.constant('connecting'))}`)
		}
		return Option.filter(moment, one => this.dressed(one))
	}

	private controls() {
		const track = this.on.world.camera.track
		return this.on.door.benchmark?.input() ?? this.on.world.hands.ask({lock: track.slot, yaw: track.yaw})
	}

	// Whether everybody in it has a body to be drawn with.
	private dressed(moment: Moment) {
		if (this.playing) this.on.world.atlas.picture(moment.standing, moment.dt)
		for (const task of this.on.wardrobe.asks([...moment.standing, ...moment.folk])) {
			this.on.run(Effect.ignore(task, {log: 'Warn', message: 'Figure load failed'}))
		}
		const isReady = this.on.wardrobe.ready()
		if (!isReady) this.on.watch.gate('wardrobe')
		else if (this.playing) this.on.watch.gate('none')
		if (isReady) this.on.watch.mark(Step.Land)
		return isReady
	}

	private follow(moment: Moment) {
		const cam = this.on.world.camera.step(secondsOf(moment.dt), moment.player, {
			aspect: this.on.canvas.element.width / this.on.canvas.element.height,
			calm: this.on.calm.matches,
			standing: moment.standing
		})
		if (this.on.world.camera.ink > 0 || String.isNonEmpty(this.on.canvas.element.style.opacity)) {
			this.on.canvas.element.style.opacity = this.on.world.camera.ink > 0 ? `${1 - this.on.world.camera.ink}` : ''
		}
		if (this.on.world.hands.takeClick()) moment.session.dry()
		this.on.watch.mark(Step.Camera)
		const events = moment.session.events()
		this.on.watch.mark(Step.Events)
		moment.session.hear(events, moment.standing, {x: cam[0], y: cam[1], yaw: cam[3], z: cam[2]}, moment.focus)
		this.on.watch.mark(Step.Sound)
		Option.map(moment.player, one => {
			const deeds = deedsOf(events, one.me.slot)
			this.on.watch.counts('dashes', deeds.dashes)
			this.on.watch.counts('grapples', deeds.grapples)
			this.on.watch.counts('parries', deeds.parries)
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
		const drawn = this.on.engine.draw(this.on.lagoon.scenery, {
			cam,
			picture: () => this.figures(moment, cam, {events, slot}),
			sky: moment.focus.sky,
			state: {
				calm: this.on.calm.matches,
				...this.on.door.look,
				hero: [moment.focus.x, moment.focus.y, moment.focus.z, cloak?.main ?? 0],
				near: this.on.world.camera.near,
				punch: this.accent.punch(events, slot, moment.now),
				seals: Option.getOrUndefined(moment.session.roster())?.seals() ?? [],
				sink: this.on.world.sheet.sink
			},
			time: moment.now / 1000
		})
		this.streaming = !drawn
		if (!drawn) {
			if (this.on.phase() === 'covered') this.on.watch.gate('land')
			return
		}
		this.hand(moment)
		if (this.on.phase() === 'covered') this.on.lifts()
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
		const environment = this.on.lagoon.environment
		environment.step(moment.focus, standing, told.events, {
			calm: this.on.calm.matches,
			resumed: this.unseen.away,
			time: moment.now / 1000,
			wind: moment.focus.sky.wind
		})
		this.unseen = {away: false, events: [], seconds: 0}
		const eye = new Vec(cam[0], cam[1], cam[2])
		this.cloth = this.on.world.actors.show([...standing, ...moment.folk], eye, seconds, {
			calm: this.on.calm.matches,
			environment,
			events: told.events,
			now: moment.now,
			session: this.on.door.line
		})
		this.on.watch.mark(Step.Figures)
		const colour: RenderStateOptions = Option.match(this.on.paint.current, {
			onNone: () => ({}),
			onSome: fx =>
				fx.update({
					calm: this.on.calm.matches,
					cam,
					environment,
					events: told.events,
					pose: nth => this.on.world.actors.pose(nth),
					seconds,
					slot: told.slot,
					standing,
					wall: environment.time
				})
		})
		this.on.watch.mark(Step.Effects)
		this.shown = {ink: 1 - (colour.style ?? 1), standing}
		return {
			colour: {...colour, cage: this.on.world.actors.cage},
			glass: (pass: GPURenderPassEncoder, view: Float32Array<ArrayBuffer>) => {
				this.on.door.shapes(this.on.world.hands.edges, view)
				this.on.world.hands.draw(pass, this.on.world.brushes, view, {
					at: moment.now,
					eye: {at: eye, pitch: this.on.world.camera.view.pitch, yaw: this.on.world.camera.view.yaw},
					lock: this.on.world.camera.track.slot,
					player: moment.player,
					seconds,
					standing,
					visible: Array.filter(
						standing,
						one =>
							one.nth === 0 ||
							(one.ink < 1 &&
								this.on.world.actors.drawn(one.nth) &&
								this.on.world.camera.view.seen(shiftOf(one).add(one.body.rig.chest.at)) &&
								!this.on.world.camera.sight.walled(one.body))
					)
				})
			}
		}
	}

	// The graphics chip has this picture's work, and says when it is done.
	private hand(moment: Moment) {
		const handed = this.on.watch.hands()
		const drawn = Array.countBy(moment.standing, one => this.on.world.actors.drawn(one.nth))
		this.on.engine.meter.add(Count.ActorsDrawn, drawn)
		this.on.engine.meter.add(Count.ActorsCulled, moment.standing.length - drawn)
		this.on.engine.meter.picture()
		this.on.watch.mark(Step.Encode)
		const complete = this.on.door.benchmark?.submit({
			figures: {...this.on.engine.meter.counts, ...this.on.watch.drawing},
			graphics: this.on.watch.load.graphics,
			memory: this.on.engine.meter.memory,
			sound: moment.session.soundStats({ends: false}),
			work: performance.now() - moment.now
		})
		this.on.run(
			Effect.andThen(
				Effect.promise(() => this.on.engine.device.queue.onSubmittedWorkDone()),
				Effect.sync(() => {
					this.on.watch.finishes(handed)
					complete?.(performance.now())
				})
			)
		)
	}

	// What the play looks like now, for whoever reads of it in Scope.
	private scene(window: {readonly ends: boolean}) {
		const session = Option.getOrUndefined(this.on.door.line)
		const hour = hourOf(session?.sky() ?? CLEAR)
		const audio = session?.soundStats(window) ?? EMPTY_SOUND_STATS
		return {
			connected: Predicate.isNotUndefined(session),
			...session?.network(window),
			device: this.on.world.hands.device,
			...crowdOf(this.shown.standing),
			'gpu.bufferMb': Number.round(this.on.engine.meter.buffers / 1e6, 1),
			'gpu.textureMb': Number.round(this.on.engine.meter.textures / 1e6, 1),
			height: this.on.canvas.element.height,
			ink: this.shown.ink,
			memory: Number.round((this.on.engine.meter.buffers + this.on.engine.meter.textures) / 1e6, 0),
			mode: this.on.door.mode,
			night: Number.round(hour.night, 2),
			rain: Number.round(hour.rain, 2),
			'render.pixels': this.on.canvas.element.width * this.on.canvas.element.height,
			'render.scale': this.on.canvas.sharpness.scale,
			'sound.created': audio.created,
			'sound.nodes': audio.nodes,
			'sound.peakNodes': audio.peakNodes,
			'sound.peakVoices': audio.peakVoices,
			'sound.voices': audio.voices,
			width: this.on.canvas.element.width
		}
	}
}
