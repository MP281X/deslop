// Ties the room, the rules, the picture, the sound, the camera and the hands together, once a picture.
import {Array, Function, Number, Option, Predicate, Schema, String, Tuple, pipe} from 'effect'

import {Effects} from './effects.ts'
import {Hands} from './hands.ts'
import {Hud} from './hud.ts'
import type {Input, InputDevice, Press} from './input.ts'
import {Music} from './music.ts'
import {Pulse} from './pulse.ts'
import {attachFullscreen} from './screen.ts'
import {Sound} from './sound.ts'
import {holdZoom} from './zoom.ts'

import {INK} from '#looks/list.ts'
import {Look} from '#looks/look.ts'
import {weatherOf} from '#looks/weather.ts'
import {Cast} from '#rig/cast.ts'
import type {FigureAssets} from '#rig/figures.ts'
import type {Room} from '#room/client.ts'
import {Brain, SKILL} from '#rules/brain.ts'
import type {SkillName} from '#rules/brain.ts'
import {Camera} from '#rules/camera.ts'
import type {CameraTarget} from '#rules/camera.ts'
import type {OrientedBox} from '#rules/hits.ts'
import {clamp, fx, fz, hyp2, rx, rz} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {meaning, threat} from '#rules/meaning.ts'
import {STEP} from '#rules/sim.ts'
import type {ActionKind, FighterInput} from '#rules/sim.ts'

// Fewer dots across than this and the pen lines break.
const LEAST = 700
// Thinner than this the eye may look past it.
const THIN = 0.4

// The edges of the page a phone may keep for itself.
const Side = Schema.Literals(['paddingBlockEnd', 'paddingBlockStart', 'paddingInlineEnd', 'paddingInlineStart'])

export type PlayPage = {
	readonly body: HTMLElement
	readonly canvas: HTMLCanvasElement
	readonly full: Option.Option<HTMLButtonElement>
	readonly hands: HTMLCanvasElement
	readonly hud: HTMLCanvasElement
	readonly known: readonly string[]
}

// A page without storage only teaches again.
function remember(key: string, value = '1') {
	try {
		localStorage.setItem(key, value)
	} catch {
		// Nothing to keep it in.
	}
}

function positiveOr(value: number, fallback: number) {
	return value > 0 ? value : fallback
}

export class Play {
	readonly cam = new Camera()
	readonly hands: Hands
	readonly hud: Hud
	readonly input: Input
	readonly look: Look
	readonly cast: Cast
	readonly pulse = new Pulse()
	readonly room: Room
	readonly sound = new Sound()

	private readonly body: HTMLElement
	private readonly canvas: HTMLCanvasElement
	private readonly effects: Effects
	private readonly music = new Music(this.sound)
	private readonly fullButton: Option.Option<HTMLButtonElement>
	private readonly isStill: boolean
	private readonly bot: Option.Option<Brain> = Option.none()
	private readonly houses: readonly OrientedBox[]

	private tall = 0
	private lastFrame = 0
	private openedAt = 0
	private lastScale = -1
	private learnedSaved = false
	private viewOverride: Option.Option<{readonly aim: Vec3; readonly pos: Vec3}> = Option.none()
	private rafId = 0
	private running = false
	private detachFull: () => void = Function.constVoid

	constructor(
		room: Room,
		page: PlayPage,
		assets: FigureAssets,
		options: {readonly bot?: SkillName; readonly still?: boolean} = {}
	) {
		this.room = room
		this.body = page.body
		this.canvas = page.canvas
		this.fullButton = page.full
		this.isStill = options.still === true
		this.cam.mode = 2
		this.hud = new Hud(page.hud)
		this.look = new Look(page.canvas, room.world.sim.o.place, room.world.sim.ground, {
			coarse: matchMedia('(pointer: coarse)').matches,
			preserve: this.isStill
		})
		this.houses = Array.filter(
			this.look.town.solids,
			box => Array.countBy([box.l, box.t, box.w], half => half > THIN) > 1
		)
		this.cam.veils = this.look.town.veils
		this.cast = new Cast(this.look.stage.gl, assets)
		this.hands = new Hands(page.canvas, page.hands, {
			host: {
				any: () => {
					this.sound.wake()
				},
				device: device => {
					this.useDevice(device)
				},
				fits: lesson => {
					if (lesson === 'dodge') return Option.exists(this.threat(), blow => blow.left < 0.8)
					return lesson !== 'down' || room.world.sim.boss.s !== 'wait'
				},
				isLast: () => Option.exists(this.threat(), blow => blow.left < 0.36),
				key: code => {
					if (code === 'KeyM') this.sound.toggleMute()
					if (code === 'KeyH' || code === 'Slash') this.hands.again()
				},
				learned: lessons => {
					remember('signal-hands', Array.join(lessons, ' '))
				},
				tap: (x, y) => this.chooseAt(x, y),
				wantsUp: () => (Option.exists(this.threat(), blow => blow.isLow && blow.left < 0.6) ? 1 : 0)
			},
			known: page.known
		})
		this.input = this.hands.input
		this.effects = new Effects({
			cam: this.cam,
			cast: this.cast,
			input: this.input,
			play: (name, gain, where) => {
				this.playAudio(name, gain, where)
			},
			sim: () => this.room.world.sim,
			step: n => {
				this.sound.step = n
			}
		})
		if (Predicate.isNotUndefined(options.bot)) {
			this.bot = Option.some(new Brain(room.world.sim, room.world.mine, SKILL[options.bot]))
			this.input.nograb = true
		}
		this.useDevice(this.input.device)
		this.resize()
	}

	private useDevice(device: InputDevice) {
		this.cam.thumb = device === 'touch'
	}

	private threat() {
		return threat(this.room.world.sim, this.room.world.sim.me)
	}

	private seen(at: Vec3) {
		const [w, height] = this.viewportSize()
		const p = this.cam.see(at[0], at[1], at[2], w / height)
		return p.f > 0.2
			? Option.some({f: p.f, x: (Number.increment(p.x) / 2) * w, y: ((1 - p.y) / 2) * height})
			: Option.none()
	}

	private lockAt(target: CameraTarget) {
		if (target !== this.room.world.sim.boss) return Tuple.make(target.x, target.y + 0.7, target.z)
		return this.room.world.sim.boss.bones[this.room.world.sim.boss.face === 2 ? 'eye' : 'heart']
	}

	// A finger on somebody else than the one you hold takes them.
	private chooseAt(x: number, y: number) {
		const sim = this.room.world.sim
		const chosen = Array.findFirst(
			sim.targets(sim.me),
			target =>
				!Option.contains(this.cam.lock, target) &&
				Option.exists(this.seen(this.lockAt(target)), at => hyp2(at.x - x, at.y - y) < 46)
		)
		Option.map(chosen, target => {
			this.cam.choose(sim, target)
			this.playAudio('clean', 0.5)
		})
		return Option.isSome(chosen)
	}

	setView(pos: Vec3, aim: Vec3) {
		this.viewOverride = Option.some({aim, pos})
	}

	clearView() {
		this.viewOverride = Option.none()
	}

	listen() {
		this.input.attach()
		holdZoom(this.body.ownerDocument)
		this.detachFull = attachFullscreen(this.body.ownerDocument, this.fullButton, this.input)
		addEventListener('resize', this.onResize)
	}

	private readonly onResize = () => {
		this.resize()
	}

	private viewportSize() {
		return Tuple.make(
			positiveOr(this.canvas.clientWidth, positiveOr(innerWidth, 1)),
			positiveOr(this.canvas.clientHeight, positiveOr(innerHeight, 1))
		)
	}

	private desiredDpr() {
		const [w] = this.viewportSize()
		return this.pulse.scale(
			Number.min(positiveOr(devicePixelRatio, 1), this.room.world.choice.sliders.scale),
			LEAST / w
		)
	}

	// How much of an edge the phone keeps for itself.
	private edge(side: typeof Side.Type) {
		return pipe(
			getComputedStyle(this.body)[side],
			String.replace('px', ''),
			Number.parse,
			Option.getOrElse(Function.constant(0))
		)
	}

	resize() {
		const [w, height] = this.viewportSize()
		const dpr = this.desiredDpr()
		this.lastScale = dpr
		this.look.resize(w, height, dpr)
		this.tall = clamp((height / w - 0.8) / 0.9)
		const d = Number.min(positiveOr(devicePixelRatio, 1), 2)
		this.hud.fit(w, height, {d, left: this.edge('paddingInlineStart'), top: this.edge('paddingBlockStart')})
		this.hands.size(w, height, {
			d,
			left: this.edge('paddingInlineStart'),
			low: this.edge('paddingBlockEnd'),
			right: this.edge('paddingInlineEnd')
		})
	}

	start() {
		if (this.running) return
		this.running = true
		this.lastFrame = 0
		const loop = (now: number) => {
			if (!this.running) return
			this.rafId = requestAnimationFrame(loop)
			if (document.hidden) {
				this.lastFrame = now
				return
			}
			const dt = this.lastFrame > 0 ? (now - this.lastFrame) / 1000 : 1 / 60
			this.lastFrame = now
			const began = performance.now()
			const clamped = clamp(dt, 0.0005, 0.05)
			// Before drawing: a new size wipes the picture.
			if (Math.abs(this.desiredDpr() - this.lastScale) > 0.08) this.resize()
			this.step(clamped)
			this.draw(clamped)
			const scriptMs = performance.now() - began
			if (this.openedAt === 0 && this.room.isReady()) {
				this.openedAt = performance.now()
				this.body.classList.add('on')
			}
			Option.map(
				this.pulse.beat(dt * 1000, scriptMs, this.room.world.people.length, {
					opened: this.openedAt,
					scale: this.lastScale
				}),
				feeling => {
					this.room.feel(feeling)
				}
			)
		}
		this.rafId = requestAnimationFrame(loop)
	}

	stop() {
		this.running = false
		cancelAnimationFrame(this.rafId)
		this.detachFull()
		this.input.dispose()
		removeEventListener('resize', this.onResize)
	}

	private playAudio(
		name: string,
		gain = 1,
		where: Option.Option<{readonly x: number; readonly z: number}> = Option.none()
	) {
		if (this.isStill || !this.sound.isOpen) return
		const dx = Option.match(where, {onNone: Function.constant(0), onSome: at => at.x - this.room.world.mine.x})
		const dz = Option.match(where, {onNone: Function.constant(0), onSome: at => at.z - this.room.world.mine.z})
		const side = (dx * rx(this.cam.yaw) + dz * rz(this.cam.yaw)) / 14
		this.sound.play(name, clamp(1.15 - hyp2(dx, dz) / 34) * gain, clamp(side, -0.7, 0.7))
	}

	private drainEvents() {
		const world = this.room.world
		if (world.sim.lesson === 3 && world.sim.o.learn && !this.isStill && !this.learnedSaved) {
			this.learnedSaved = true
			remember('signal')
		}
		this.effects.drain(world.events)
		if (Array.some(world.events, event => event.t === 'again')) this.music.again()
		world.events.length = 0
	}

	// Said to the fighter at once: a press between two steps of the rules, or while the picture holds still, is not lost.
	private act(press: Press, stick: {readonly mx: number; readonly mz: number}) {
		const me = this.room.world.sim.me
		if (press.button === 'lock') {
			this.playAudio(this.cam.toggle(this.room.world.sim, me) === 'on' ? 'clean' : 'dry', 0.5)
			return
		}
		const isHeld = press.isHeld || Option.contains(press.stroke, 'down')
		const action: ActionKind =
			press.button === 'hit' ? meaning(this.room.world.sim, me, {...stick, isHeld}) : press.button
		if (press.amend) me.amend(action)
		else me.press(action, {isMore: press.isHeld})
	}

	private readPlayerInput(dt: number) {
		const sim = this.room.world.sim
		const frame = this.hands.read(dt, sim.me)
		const stick = {
			mx: frame.x * rx(this.cam.yaw) + frame.y * fx(this.cam.yaw),
			mz: frame.x * rz(this.cam.yaw) + frame.y * fz(this.cam.yaw)
		}
		for (const press of frame.press) this.act(press, stick)
		for (const flick of frame.flick) {
			if (this.cam.flick(sim, sim.me, flick)) this.playAudio('clean', 0.5)
		}
		return {
			fighterInput: {
				...stick,
				brace: false,
				hold: frame.isHitHeld,
				press: [],
				run: frame.isDodgeHeld
			} satisfies FighterInput,
			look: frame.look,
			pressedCount: Array.countBy(frame.press, press => press.button !== 'lock')
		}
	}

	private advanceFrameDt(dt: number, pressedCount: number) {
		if (pressedCount > 0 && this.effects.hold > 0 && this.effects.hold < 0.05 && !this.room.world.sim.won) {
			this.effects.hold = 0
		}
		const afterHold = this.effects.hold > 0 ? 0 : dt
		if (this.effects.hold > 0) this.effects.hold -= dt
		const d = this.effects.slowmo > 0 ? afterHold * 0.3 : afterHold
		if (this.effects.slowmo > 0) this.effects.slowmo -= dt
		return d
	}

	private maybeRestartFight(pressedCount: number) {
		const endT: number = this.room.world.sim.endT
		const won: boolean = this.room.world.sim.won
		if (this.room.world.isOnline || endT <= 0) return
		if (endT <= (won ? 6 : 2) && (endT <= (won ? 3 : 1.1) || pressedCount === 0)) return
		this.room.world.sim.start()
		if (this.learnedSaved) this.room.world.sim.lesson = 3
	}

	// What stands between the eye and you: the houses, and the posts as high as they still are.
	private walls() {
		return [
			...this.houses,
			...Array.map(
				this.room.world.sim.stubs,
				s =>
					({
						A: [0, 1, 0],
						N: [0, 0, 1],
						W: [1, 0, 0],
						c: [s.x, s.y + s.tall / 2, s.z],
						l: s.tall / 2,
						t: s.w,
						w: s.w
					}) satisfies OrientedBox
			)
		]
	}

	step(dt: number) {
		this.cam.scale = this.room.world.choice.sliders.camera
		const inputState = Option.match(this.bot, {
			onNone: () => this.readPlayerInput(dt),
			onSome: brain => {
				const fighterInput = brain.think(dt)
				for (const action of fighterInput.press) this.room.world.sim.me.press(action)
				return {fighterInput: {...fighterInput, press: []}, look: {x: 0, y: 0}, pressedCount: fighterInput.press.length}
			}
		})
		this.room.world.sim.me.eye = Option.some(this.cam.yaw)
		// Joining a game may give you another place.
		for (const p of this.room.world.sim.people) p.setThumb({thumb: this.cam.thumb && p === this.room.world.sim.me})
		const d = this.advanceFrameDt(dt, inputState.pressedCount)
		this.maybeRestartFight(inputState.pressedCount)
		if (d > 0) this.room.step(d, inputState.fighterInput)
		if (Array.isArrayNonEmpty(this.room.world.events)) this.drainEvents()
		this.cam.walls = this.walls()
		this.cam.step(d > 0 ? dt : dt * 0.25, this.room.world.sim, this.room.world.sim.me, inputState.look, this.tall)
		if (!this.isStill && this.sound.isOpen) this.music.step(dt, this.room.world.sim)
	}

	private view() {
		const pitch = this.cam.aimValue
		const x = this.cam.x + this.cam.kx * 0.1
		const y = this.cam.y + this.cam.ky * 0.1
		const z = this.cam.z + this.cam.kz * 0.1
		return Option.match(this.viewOverride, {
			onNone: () => ({
				aimX: x + fx(this.cam.yaw) * Math.cos(pitch),
				aimY: y + Math.sin(pitch),
				aimZ: z + fz(this.cam.yaw) * Math.cos(pitch),
				fov: this.cam.fov,
				x,
				y,
				z
			}),
			onSome: v => ({aimX: v.aim[0], aimY: v.aim[1], aimZ: v.aim[2], fov: 50, x: v.pos[0], y: v.pos[1], z: v.pos[2]})
		})
	}

	draw(realDt = 1 / 60) {
		const world = this.room.world
		const slowDt = this.effects.slowmo > 0 ? realDt * 0.3 : realDt
		const dt = this.effects.hold > 0 ? 0 : slowDt
		const view = this.view()
		const me: Vec3 = [world.sim.me.x + world.errX, world.sim.me.y + world.errY, world.sim.me.z + world.errZ]
		this.look.followGround(world.sim.ground, world.sim.stubs)
		this.look.weather = weatherOf(world.choice.one.sky)
		this.cast.show(world.sim, {
			dt,
			eye: [view.x, view.y, view.z],
			off: [world.errX, world.errY, world.errZ],
			time: world.sim.time
		})
		if (this.cast.stepped) this.playAudio('foot')
		this.look.rings = this.cast.rings
		this.look.render(view, this.cast, {
			dt: realDt,
			go: clamp(hyp2(world.sim.me.vx, world.sim.me.vz) / 9),
			isColour: world.choice.one.look !== INK,
			me,
			time: world.sim.time
		})
		this.hud.draw(realDt, world.sim)
		const lock = Option.isSome(this.viewOverride) ? Option.none<CameraTarget>() : this.cam.lock
		this.hands.draw(
			realDt,
			Option.flatMap(lock, target =>
				Option.map(this.seen(this.lockAt(target)), at => ({size: clamp(130 / at.f, 13, 26), x: at.x, y: at.y}))
			)
		)
		return true
	}

	run(seconds: number) {
		for (const _ of Array.range(1, Number.max(1, Number.round(seconds / STEP, 0)))) this.step(STEP)
	}

	dispose() {
		this.stop()
		this.cast.dispose()
		this.look.dispose()
	}
}
