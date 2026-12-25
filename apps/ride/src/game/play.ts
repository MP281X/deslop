// Ties the room, rules, ink-and-paint WebGL2 look, skinned figures, HUD, sound, camera, input, and dynamic resolution together.
import {Array, Function, MutableRef, Number, Option, Predicate, Result, String, Tuple, pipe} from 'effect'

import {Hands} from './hands.ts'
import {Hud} from './hud.ts'
import type {Input, InputDevice, Press} from './input.ts'
import {Pulse} from './pulse.ts'
import {attachFullscreen} from './screen.ts'
import {Sound} from './sound.ts'
import {holdZoom} from './zoom.ts'

import {Look} from '#looks/look.ts'
import {K} from '#looks/parts.ts'
import {HALF} from '#places/place.ts'
import type {Stub} from '#places/place.ts'
import {Cast, drawWeapon} from '#rig/cast.ts'
import type {FigureAssets} from '#rig/figures.ts'
import type {Room} from '#room/client.ts'
import {Brain, SKILL} from '#rules/brain.ts'
import type {SkillName} from '#rules/brain.ts'
import {Camera} from '#rules/camera.ts'
import type {CameraTarget} from '#rules/camera.ts'
import {add, clamp, cross, damp, dot, fx, fz, hyp2, len, lerp, mix, mul, rng, rx, rz, sub, unit} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'
import {meaning, threat} from '#rules/meaning.ts'
import {partAt, shapes} from '#rules/pose.ts'
import {Fighter, STEP, heldFor} from '#rules/sim.ts'
import type {ActionKind, CutMark, FighterInput, SimEvent} from '#rules/sim.ts'
import {WEAPON_BY_ID} from '#weapons/list.ts'

const X_AXIS: Vec3 = [1, 0, 0]
const Y_AXIS: Vec3 = [0, 1, 0]
const Z_AXIS: Vec3 = [0, 0, 1]
const INK: Vec3 = [0.02, 0.02, 0.02]
const PALE: Vec3 = [0.8, 0.8, 0.8]
const CREAM: Vec3 = [1, 0.96, 0.86]
const RED: Vec3 = [0.8, 0.035, 0.02]
const CONFETTI: readonly Vec3[] = [[0.98, 0.52, 0.18], CREAM, [0.42, 0.65, 0.16], [0.16, 0.44, 0.88], INK]
const HERO_COLS: readonly Vec3[] = [CREAM, INK, CREAM]
const MATE_COLS: readonly Vec3[] = [PALE, INK]
const BIG_COLS: readonly Vec3[] = [RED, INK, RED, RED]

type Bit = {
	readonly a: number
	readonly fall: number
	readonly g: number
	readonly gay: boolean
	readonly k: Vec3
	readonly l: number
	readonly p: Vec3
	readonly rest: boolean
	readonly s: number
	readonly solid: boolean
	readonly t: number
	readonly v: Vec3
	readonly w: number
}

type Crack = {readonly lines: readonly (readonly [number, number, number][])[]; t: number}
type Ring = {
	readonly s: number
	readonly t: number
	readonly w: boolean
	readonly x: number
	readonly y: number
	readonly z: number
}
type Slash = {readonly d: Vec3; readonly n: number; readonly p: Vec3; readonly t: number}
type TrailSample = {readonly c: Vec3; readonly t: number; readonly tip: Vec3}
type MarkVisual = CutMark & {t: number; wait: boolean}

type SprayOptions = {
	readonly col?: Vec3
	readonly fall?: number
	readonly size: number
	readonly up?: number
	readonly v: number
}

type PuffRingOptions = {readonly s?: number; readonly t?: number; readonly w?: boolean; readonly y?: number}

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

function readVec3(value: unknown) {
	if (!Array.isArray(value) || value.length < 3) return Option.none<Vec3>()
	const x = value[0]
	const y = value[1]
	const z = value[2]
	if (Predicate.isNumber(x) && Predicate.isNumber(y) && Predicate.isNumber(z)) {
		return Option.some<Vec3>(Tuple.make(x, y, z))
	}
	return Option.none<Vec3>()
}

function readCutMark(value: unknown) {
	if (!Predicate.isObject(value)) return Option.none<CutMark>()
	if (
		!Predicate.hasProperty(value, 'dir') ||
		!Predicate.hasProperty(value, 'f') ||
		!Predicate.hasProperty(value, 'i') ||
		!Predicate.hasProperty(value, 'off') ||
		!Predicate.hasProperty(value, 'part') ||
		!Predicate.hasProperty(value, 'yaw')
	) {
		return Option.none<CutMark>()
	}
	const dir = Option.getOrUndefined(readVec3(value.dir))
	const off = Option.getOrUndefined(readVec3(value.off))
	if (
		Predicate.isUndefined(dir) ||
		Predicate.isUndefined(off) ||
		!Predicate.isNumber(value.f) ||
		!Predicate.isNumber(value.i) ||
		!Predicate.isString(value.part) ||
		!Predicate.isNumber(value.yaw)
	) {
		return Option.none<CutMark>()
	}
	return Option.some<CutMark>({dir, f: value.f, i: value.i, off, part: value.part, yaw: value.yaw})
}

function readAtField(value: unknown) {
	if (!Predicate.isObject(value) || !Predicate.hasProperty(value, 'at')) return Option.none<Vec3>()
	return readVec3(value.at)
}

function readByField(value: unknown) {
	if (!Predicate.isObject(value) || !Predicate.hasProperty(value, 'by')) return Option.none<Fighter>()
	return value.by instanceof Fighter ? Option.some(value.by) : Option.none<Fighter>()
}

function readPoint3(value: unknown) {
	if (
		!Predicate.isObject(value) ||
		!Predicate.hasProperty(value, 'x') ||
		!Predicate.hasProperty(value, 'z') ||
		!Predicate.isNumber(value.x) ||
		!Predicate.isNumber(value.z)
	) {
		return Option.none<{readonly x: number; readonly y: number; readonly z: number}>()
	}
	return Option.some({
		x: value.x,
		y: Predicate.hasProperty(value, 'y') && Predicate.isNumber(value.y) ? value.y : 0,
		z: value.z
	})
}

function readHitPayload(value: unknown) {
	if (!Predicate.isObject(value) || !Predicate.hasProperty(value, 'at') || !Predicate.hasProperty(value, 'dir')) {
		return Option.none()
	}
	if (!Predicate.hasProperty(value, 'w') || !Predicate.isNumber(value.w)) return Option.none()
	const at = Option.getOrUndefined(readVec3(value.at))
	const dir = Option.getOrUndefined(readVec3(value.dir))
	if (Predicate.isUndefined(at) || Predicate.isUndefined(dir)) return Option.none()
	return Option.some({
		air: Predicate.hasProperty(value, 'air') && value.air === true,
		at,
		dir,
		mark: Predicate.hasProperty(value, 'mark') ? readCutMark(value.mark) : Option.none<CutMark>(),
		n: Predicate.hasProperty(value, 'n') && Predicate.isNumber(value.n) ? Option.some(value.n) : Option.none<number>(),
		w: value.w
	})
}

function readClangPayload(value: unknown) {
	if (
		!Predicate.isObject(value) ||
		!Predicate.hasProperty(value, 'at') ||
		!Predicate.hasProperty(value, 'dir') ||
		!Predicate.hasProperty(value, 'part') ||
		!Predicate.isString(value.part)
	) {
		return Option.none()
	}
	const at = Option.getOrUndefined(readVec3(value.at))
	const dir = Option.getOrUndefined(readVec3(value.dir))
	if (Predicate.isUndefined(at) || Predicate.isUndefined(dir)) return Option.none()
	return Option.some({at, dir, part: value.part})
}

function readCashPayload(value: unknown) {
	if (
		!Predicate.isObject(value) ||
		!Predicate.hasProperty(value, 'at') ||
		!Predicate.hasProperty(value, 'n') ||
		!Predicate.hasProperty(value, 'sum') ||
		!Predicate.isNumber(value.n) ||
		!Predicate.isNumber(value.sum)
	) {
		return Option.none()
	}
	const at = Option.getOrUndefined(readVec3(value.at))
	if (Predicate.isUndefined(at)) return Option.none()
	return Option.some({at, n: value.n, sum: value.sum})
}

function sampleSwoosh(samples: readonly TrailSample[], u: number) {
	const x = clamp(u) * Number.decrement(samples.length)
	const i = Number.min(samples.length - 2, Math.floor(x))
	const a = samples[Number.decrement(samples.length) - i]
	const b = samples[samples.length - 2 - i]
	if (Predicate.isUndefined(a) || Predicate.isUndefined(b)) {
		return Tuple.make(Tuple.make(0, 0, 0), Tuple.make(0, 1, 0))
	}
	const frac = x - i
	const c = mix(a.c, b.c, frac)
	const p = sub(a.tip, a.c)
	const q = sub(b.tip, b.c)
	return Tuple.make(c, mul(unit(mix(p, q, frac)), lerp(len(p), len(q), frac)))
}

function landBit(b: Bit, nextT: number, hitP: Vec3, dampedV: Vec3, opts: {readonly resting: boolean}) {
	if (!b.solid) {
		return {
			...b,
			p: hitP,
			rest: opts.resting,
			t: nextT,
			v: Tuple.make(dampedV[0] * 0.6, 0, dampedV[2] * 0.6)
		} satisfies Bit
	}
	const hitV: Vec3 = [dampedV[0] * 0.45, dampedV[1] * -0.3, dampedV[2] * 0.45]
	const nextRest = Math.abs(hitV[1]) < 0.7 ? true : opts.resting
	return {...b, g: nextRest ? b.g : b.a + b.w * nextT, p: hitP, rest: nextRest, t: nextT, v: hitV} satisfies Bit
}

function advanceBit(b: Bit, dt: number, groundY: number) {
	const nextT = b.t + dt
	const falling = !b.rest
	const baseV: Vec3 = falling ? [b.v[0], b.v[1] - b.fall * dt, b.v[2]] : b.v
	const dampedV: Vec3 = falling && b.gay ? mul(baseV, Math.exp(-1.6 * dt)) : baseV
	const driftX = falling && b.gay ? Math.sin(nextT * 5 + b.a) * dt * 0.5 : 0
	const movedP: Vec3 = falling ? add([b.p[0] + driftX, b.p[1], b.p[2]], dampedV, dt) : b.p
	const resting = b.rest && movedP[1] - groundY <= 0.4
	if (movedP[1] < groundY && movedP[1] > groundY - 1.5) {
		return landBit(b, nextT, [movedP[0], groundY, movedP[2]], dampedV, {resting})
	}
	return {...b, g: resting ? b.g : b.a + b.w * nextT, p: movedP, rest: resting, t: nextT, v: dampedV} satisfies Bit
}

type EventHandler = (play: Play, ev: SimEvent, fighter: Option.Option<Fighter>) => void

const EVENT_HANDLERS: Readonly<Record<string, EventHandler>> = {
	again: play => {
		play.onAgainEvent()
	},
	back: (play, ev) => {
		play.onBackEvent(ev.v)
	},
	begin: play => {
		play.onBeginEvent()
	},
	bent: (play, ev) => {
		play.onBentEvent(ev.v)
	},
	blades: (play, ev, fighter) => {
		play.onClashEvent(ev.v, fighter)
	},
	blow: (play, ev) => {
		play.onBlowEvent(ev.v)
	},
	break: (play, ev) => {
		play.onBreakEvent(ev.who)
	},
	broken: play => {
		play.onBrokenEvent()
	},
	cash: (play, ev, fighter) => {
		play.onCashEvent(ev.v, fighter)
	},
	clang: (play, ev, fighter) => {
		play.onClangEvent(ev.v, fighter)
	},
	comes: (play, _ev, fighter) => {
		play.onComesEvent(fighter)
	},
	dead: play => {
		play.onDeadEvent()
	},
	down: (play, ev, fighter) => {
		play.onHurtEvent(ev.t, fighter)
	},
	finish: (play, ev, fighter) => {
		play.onFinishEvent(ev.v, fighter)
	},
	fizz: (play, _ev, fighter) => {
		play.onLostChainEvent(fighter)
	},
	flat: play => {
		play.onThudEvent()
	},
	gone: (play, _ev, fighter) => {
		play.onGoneEvent(fighter)
	},
	ground: (play, ev) => {
		play.onGroundEvent(ev.v, ev.who)
	},
	hit: (play, ev, fighter) => {
		play.onHitEvent(ev.v, fighter)
	},
	hop: (play, ev, fighter) => {
		play.onHopEvent(ev.v, fighter)
	},
	hurt: (play, ev, fighter) => {
		play.onHurtEvent(ev.t, fighter)
	},
	jump: (play, ev, fighter) => {
		play.onJumpEvent(ev.v, fighter)
	},
	land: (play, ev, fighter) => {
		play.onLandEvent(ev.v, fighter)
	},
	link: (play, ev) => {
		play.onLinkEvent(ev.v)
	},
	lost: (play, _ev, fighter) => {
		play.onLostChainEvent(fighter)
	},
	nudge: (play, ev, fighter) => {
		play.onNudgeEvent(ev.v, fighter)
	},
	open: play => {
		play.onOpenEvent()
	},
	parry: (play, ev, fighter) => {
		play.onParryEvent(ev.v, fighter)
	},
	pass: (play, ev, fighter) => {
		play.onParryEvent(ev.v, fighter)
	},
	pull: (play, ev, fighter) => {
		play.onRopeEvent(ev.t, fighter)
	},
	rises: play => {
		play.onRisesEvent()
	},
	second: play => {
		play.onSecondEvent()
	},
	shield: (play, ev, fighter) => {
		play.onClashEvent(ev.v, fighter)
	},
	shut: play => {
		play.onShutEvent()
	},
	slab: play => {
		play.onSlabEvent()
	},
	swing: (play, ev, fighter) => {
		play.onSwingEvent(ev.v, fighter)
	},
	throw: (play, ev, fighter) => {
		play.onRopeEvent(ev.t, fighter)
	},
	thud: play => {
		play.onThudEvent()
	},
	turning: play => {
		play.onTurningEvent()
	}
}

export class Play {
	readonly cam = new Camera()
	readonly hands: Hands
	readonly hud: Hud
	readonly input: Input
	readonly look: Look
	readonly cast: Cast
	readonly pulse: Pulse
	readonly room: Room
	readonly sound = new Sound()

	private readonly body: HTMLElement
	private readonly canvas: HTMLCanvasElement
	private readonly fullButton: Option.Option<HTMLButtonElement>
	private readonly rand = rng(5)
	private readonly isStill: boolean
	private readonly coarse: boolean

	private readonly bot: Option.Option<Brain> = Option.none()
	private bits: readonly Bit[] = []
	private cracks: readonly Crack[] = []
	private rings: readonly Ring[] = []
	private slashes: readonly Slash[] = []
	private marks: readonly MarkVisual[] = []
	private trailBall: readonly Vec3[] = []
	private trails: readonly (readonly TrailSample[])[] = Array.makeBy(13, () => [])

	private hold = 0
	private slowmo = 0
	private tint = 0
	private holeR = 0
	private beat = 0
	private bar = 0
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
		this.coarse = matchMedia('(pointer: coarse)').matches
		this.cam.mode = 2
		const pixelRatio = positiveOr(devicePixelRatio, 1)
		this.pulse = new Pulse(pixelRatio)
		this.hud = new Hud(page.hud)
		this.look = new Look(page.canvas, room.world.sim.o.place, room.world.sim.ground, {
			antialias: pixelRatio < 1.5,
			coarse: this.coarse,
			preserve: this.isStill
		})
		this.cast = new Cast(this.look.stage, assets)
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
					return (lesson !== 'across' && lesson !== 'down') || room.world.sim.boss.s !== 'wait'
				},
				isLast: () => Option.exists(this.threat(), blow => blow.left < 0.36),
				key: code => {
					if (code === 'KeyM') this.sound.toggleMute()
					if (code === 'KeyH' || code === 'Slash') this.hands.again()
				},
				learned: lessons => {
					remember('ride-hands', Array.join(lessons, ' '))
				},
				likely: () => {
					const side = room.world.sim.boss.open > 0 ? 0.4 : 0
					const isLow = Option.exists(this.threat(), blow => blow.isLow && blow.left < 0.6)
					const isGround: boolean = room.world.mine.ground
					return {down: isGround ? -0.9 : 0.35, left: side, right: side, up: (isLow ? 0.9 : 0) + (isGround ? 0.25 : 0)}
				},
				tap: (x, y) => this.chooseAt(x, y)
			},
			known: page.known
		})
		this.input = this.hands.input
		if (Predicate.isNotUndefined(options.bot)) {
			this.bot = Option.some(new Brain(room.world.sim, room.world.mine, SKILL[options.bot]))
			this.input.nograb = true
		}
		this.useDevice(this.input.device)
		this.resize()
	}

	private useDevice(device: InputDevice) {
		const isTouch = device === 'touch'
		this.room.world.mine.thumb = isTouch
		this.cam.thumb = isTouch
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
			this.playAudio('clean', Option.none(), 0.5)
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

	private groundAt(x: number, z: number) {
		// oxlint-disable-next-line @deslop/lint/no-native-method-call -- Ground.at samples arena elevation, not Array.prototype.at.
		return this.room.world.sim.ground.at(x, z)
	}

	private viewportSize() {
		return Tuple.make(
			positiveOr(this.canvas.clientWidth, positiveOr(innerWidth, 1)),
			positiveOr(this.canvas.clientHeight, positiveOr(innerHeight, 1))
		)
	}

	private desiredDpr() {
		const [w, height] = this.viewportSize()
		const sliderCap = this.room.world.choice.sliders.scale
		const autoScale = this.pulse.scale()
		const coarseCap = this.coarse ? Math.sqrt(1.9e6 / (w * height)) : 9
		return pipe(autoScale, Number.min(sliderCap), Number.min(coarseCap), Number.clamp({maximum: 2.5, minimum: 0.5}))
	}

	// How much of the lower edge the phone keeps for itself.
	private lowEdge() {
		return pipe(
			getComputedStyle(this.body).paddingBlockEnd,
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
		this.hud.size(w, height, d)
		this.hands.size(w, height, {d, low: this.lowEdge()})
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
			Option.map(this.pulse.beat(dt * 1000, scriptMs, this.room.world.people.length, this.openedAt), feeling => {
				this.room.feel(feeling)
			})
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
		who: Option.Option<{readonly x: number; readonly z: number}> = Option.none(),
		gain = 1
	) {
		if (this.isStill || !this.sound.isOpen) return
		const spatial = Option.match(who, {
			onNone: () => Tuple.make(1, 0),
			onSome: pos => {
				const dx = pos.x - this.room.world.mine.x
				const dz = pos.z - this.room.world.mine.z
				return Tuple.make(
					clamp(1.15 - hyp2(dx, dz) / 34),
					clamp((dx * rx(this.cam.yaw) + dz * rz(this.cam.yaw)) / 14, -0.7, 0.7)
				)
			}
		})
		this.sound.play(name, spatial[0] * gain, spatial[1])
	}

	private spray(p: Vec3, n: number, d: Vec3, opts: SprayOptions) {
		const up = opts.up ?? 3
		const fall = opts.fall ?? 14
		const added = Array.makeBy(n, () => {
			const a = this.rand() * 6.283
			const q = Math.sqrt(this.rand())
			const gay = Predicate.isUndefined(opts.col)
			return {
				a,
				fall: gay ? 2.5 : fall,
				g: a,
				gay,
				k: opts.col ?? CONFETTI[Math.floor(this.rand() * CONFETTI.length)] ?? CREAM,
				l: gay ? 0.9 + this.rand() * 0.9 : 0.28 + this.rand() * 0.3,
				p: Tuple.make(p[0], p[1], p[2]),
				rest: false,
				s: opts.size * (0.4 + this.rand()),
				solid: false,
				t: 0,
				v: Tuple.make(
					d[0] * opts.v * (0.4 + this.rand()) + Math.cos(a) * q * opts.v * 0.55,
					d[1] * opts.v + (this.rand() * 0.9 + 0.1) * up,
					d[2] * opts.v * (0.4 + this.rand()) + Math.sin(a) * q * opts.v * 0.55
				),
				w: 0
			} satisfies Bit
		})
		this.bits = Array.takeRight([...this.bits, ...added], 260)
	}

	private chunk(p: Vec3, n: number, s: number, v = 4) {
		const added = Array.makeBy(n, () => {
			const a = this.rand() * 6.283
			return {
				a,
				fall: 22,
				g: a,
				gay: false,
				k: PALE,
				l: 7 + this.rand() * 3,
				p: Tuple.make(p[0] + Math.cos(a) * 0.3, p[1], p[2] + Math.sin(a) * 0.3),
				rest: false,
				s: s * (0.5 + this.rand() * 0.7),
				solid: true,
				t: 0,
				v: Tuple.make(Math.cos(a) * v * this.rand(), 2 + this.rand() * 4, Math.sin(a) * v * this.rand()),
				w: this.rand() * 9
			} satisfies Bit
		})
		this.bits = Array.takeRight([...this.bits, ...added], 260)
	}

	private addCrack(x: number, z: number, n: number, r: number) {
		const lines = Array.makeBy(n, i => {
			const startAngle = (i / n) * 6.283 + this.rand() * 0.7
			const [, pts] = Array.mapAccum([0, 1, 2, 3] as const, {a: startAngle, px: x, pz: z}, state => {
				const nextA = state.a + (this.rand() - 0.5) * 1.1
				const nextX = state.px + Math.cos(nextA) * (r / 4) * (0.6 + this.rand())
				const nextZ = state.pz + Math.sin(nextA) * (r / 4) * (0.6 + this.rand())
				return [{a: nextA, px: nextX, pz: nextZ}, Tuple.make(nextX, 0, nextZ)]
			})
			return [Tuple.make(x, 0, z), ...pts]
		})
		this.cracks = Array.takeRight([...this.cracks, {lines, t: 0}], 10)
	}

	private puff(x: number, z: number, opts: PuffRingOptions = {}) {
		this.rings = [
			...this.rings,
			{s: opts.s ?? 1, t: opts.t ?? 0, w: opts.w ?? false, x, y: opts.y ?? this.groundAt(x, z), z}
		]
	}

	private addSlash(p: Vec3, d: Vec3, n: number) {
		this.slashes = Array.takeRight([...this.slashes, {d, n, p, t: 0}], 8)
	}

	private tear(at: Vec3, dir: Vec3, worth: number, who: Fighter) {
		const mine = who === this.room.world.sim.me
		const bossDx = who.x - this.room.world.sim.boss.x
		const bossDz = who.z - this.room.world.sim.boss.z
		const dist = positiveOr(hyp2(bossDx, bossDz), 1)
		const eye = mine
			? {x: this.cam.x, y: this.cam.y, z: this.cam.z}
			: {
					x: this.room.world.sim.boss.x + (bossDx / dist) * 7,
					y: this.room.world.sim.boss.base + 2.6,
					z: this.room.world.sim.boss.z + (bossDz / dist) * 7
				}
		const length = clamp(0.5 * worth ** 0.52, 0.6, 15)
		const side = this.rand() < 0.5 ? -1 : 1
		const unitDir = unit(add(dir, [0, 0.02, 0]))
		const origin: Vec3 = [
			at[0] + unitDir[0] * length * 0.3 * side,
			Number.max(this.groundAt(at[0], at[2]) + 0.6, at[1] + unitDir[1] * length * 0.25 * side),
			at[2] + unitDir[2] * length * 0.3 * side
		]
		this.look.tears.cut(origin, eye, unitDir, length, length * 0.17 + 0.12, 1 + length * 0.06)
		this.spray(origin, Number.min(26, Math.floor(5 + length * 2)), mul(unitDir, side), {
			size: 0.11,
			up: 3,
			v: 3 + length * 0.4
		})
	}

	private placeMark(m: CutMark) {
		const allShapes = shapes(this.room.world.sim.boss.bones)
		const atIdx = allShapes[m.i]
		const matched =
			atIdx?.part === m.part
				? atIdx
				: (pipe(
						allShapes,
						Array.findFirst(q => q.part === m.part),
						Option.getOrUndefined
					) ?? allShapes[1])
		if (Predicate.isUndefined(matched)) {
			return Tuple.make(this.room.world.sim.boss.x, this.room.world.sim.boss.base + 2, this.room.world.sim.boss.z)
		}
		const angle = this.room.world.sim.boss.yaw - m.yaw
		const cos = Math.cos(angle)
		const sin = Math.sin(angle)
		const rotated: Vec3 = [m.off[0] * cos + m.off[2] * sin, m.off[1], m.off[2] * cos - m.off[0] * sin]
		return add(mix(matched.a, matched.b, m.f), rotated)
	}

	private isMine(fighter: Option.Option<Fighter>) {
		return Option.contains(fighter, this.room.world.sim.me)
	}

	onSwingEvent(v: unknown, fighter: Option.Option<Fighter>) {
		const gain = this.isMine(fighter) ? 1 : 0.4
		this.playAudio(v === 'l3' || v === 'rise' || v === 'plunge' ? 'heave' : 'swing', fighter, gain)
	}

	onHitEvent(v: unknown, fighter: Option.Option<Fighter>) {
		const hit = Option.getOrUndefined(readHitPayload(v))
		if (Predicate.isUndefined(hit)) return
		const mine = this.isMine(fighter)
		const gain = mine ? 1 : 0.4
		const big = hit.w > 0.5
		this.playAudio(big ? 'chop' : 'cut', fighter, gain)
		this.spray(hit.at, big ? 14 : 8, hit.dir, {col: INK, size: big ? 0.28 : 0.2, v: big ? 9 : 6})
		this.spray(hit.at, big ? 8 : 4, hit.dir, {col: CREAM, size: big ? 0.22 : 0.15, v: big ? 11 : 8})
		this.addSlash(hit.at, hit.dir, big ? 2 : 1.3)
		Option.map(hit.mark, mark => {
			this.marks = Array.takeRight([...this.marks, {...mark, t: 0, wait: hit.air}], 30)
		})
		Option.map(fighter, f => {
			const hitWorth = hit.air ? 26 : Option.getOrElse(hit.n, Function.constant(20)) * f.power
			this.tear(hit.at, hit.dir, hitWorth, f)
		})
		if (mine) {
			this.hold = Number.max(this.hold, heldFor(hit.w))
			this.cam.kick(hit.dir[0] * (1 + hit.w * 2), hit.dir[1] * (0.6 + hit.w), hit.dir[2] * (1 + hit.w * 2))
			this.input.rumble(hit.w, 0.4 + hit.w * 0.5, 60 + hit.w * 120)
			Option.map(hit.n, amount => {
				this.hud.hit(amount, hit.at)
			})
		}
	}

	onNudgeEvent(v: unknown, fighter: Option.Option<Fighter>) {
		const actor = Option.getOrUndefined(fighter)
		const at = Option.getOrUndefined(readAtField(v))
		if (Predicate.isUndefined(actor) || Predicate.isUndefined(at)) return
		const mine = actor === this.room.world.sim.me
		this.playAudio('cut', fighter, (mine ? 1 : 0.4) * 0.8)
		this.spray(at, 6, [0, 0, 0], {col: RED, size: 0.16, v: 6})
		if (mine || Option.contains(readByField(v), this.room.world.sim.me)) {
			this.hold = Number.max(this.hold, 0.05)
			this.cam.kick(actor.vx * 0.12, 0.3, actor.vz * 0.12)
			this.input.rumble(0.4, 0.4, 90)
		}
	}

	onClashEvent(v: unknown, fighter: Option.Option<Fighter>) {
		const at = Option.getOrUndefined(readAtField(v))
		if (Predicate.isUndefined(at)) return
		this.playAudio('parry', fighter, 0.8)
		this.addSlash(at, unit([rx(this.cam.yaw), 0.7, rz(this.cam.yaw)]), 1.6)
		this.spray(at, 10, [0, 1, 0], {col: CREAM, size: 0.18, v: 6})
		if (this.isMine(fighter) || Option.contains(readByField(v), this.room.world.sim.me)) {
			this.hold = Number.max(this.hold, 0.07)
			this.input.rumble(0.3, 0.9, 110)
		}
	}

	onClangEvent(v: unknown, fighter: Option.Option<Fighter>) {
		const clang = Option.getOrUndefined(readClangPayload(v))
		if (Predicate.isUndefined(clang)) return
		const mine = this.isMine(fighter)
		const gain = mine ? 1 : 0.4
		this.playAudio(clang.part === 'door' ? 'wood' : 'stone', fighter, gain)
		this.playAudio('clang', fighter, gain)
		const back = mul(clang.dir, -1)
		this.spray(clang.at, 9, back, {col: CREAM, size: 0.16, up: 2, v: 8})
		this.chunk(clang.at, 3, 0.1, 5)
		if (mine) {
			this.hold = Number.max(this.hold, 0.09)
			this.cam.kick(back[0] * 2.4, 0.4, back[2] * 2.4)
			this.input.rumble(0.9, 1, 160)
		}
	}

	private burstCashMarks(n: number, sum: number, actor: Fighter) {
		const waiting = Array.filter(this.marks, m => m.wait)
		for (const i of Array.makeBy(waiting.length, Function.identity)) {
			const m = waiting[i]
			if (Predicate.isNotUndefined(m)) {
				m.wait = false
				const p = this.placeMark(m)
				this.spray(p, 8 + n, m.dir, {col: INK, size: 0.3, up: 4, v: 7 + n})
				this.spray(p, 5, m.dir, {col: CREAM, size: 0.24, v: 11})
				this.addSlash(p, m.dir, 1.4 + n * 0.2)
				if (i < 4) {
					const dir = i > 0 ? m.dir : unit([rx(this.cam.yaw), 0.35, rz(this.cam.yaw)])
					this.tear(p, dir, (sum / Number.min(4, waiting.length)) * (i > 0 ? 0.7 : 1.6), actor)
				}
			}
		}
	}

	onCashEvent(v: unknown, fighter: Option.Option<Fighter>) {
		const actor = Option.getOrUndefined(fighter)
		const cash = Option.getOrUndefined(readCashPayload(v))
		if (Predicate.isUndefined(actor) || Predicate.isUndefined(cash)) return
		const boss = this.room.world.sim.boss
		this.hud.cash(cash.n, cash.sum, cash.at)
		this.sound.step = cash.n
		this.playAudio('cash', Option.some(boss))
		this.playAudio('finish', Option.some(boss), 0.5 + cash.n * 0.1)
		this.hold = Number.max(this.hold, 0.1 + 0.006 * cash.n)
		this.cam.kick(0, -2.4 - cash.n * 0.4, 0)
		this.input.rumble(1, 1, 200 + cash.n * 40)
		this.burstCashMarks(cash.n, cash.sum, actor)
		if (cash.n >= 3) this.chunk([boss.x, boss.base + 2, boss.z], 3 + cash.n, 0.25, 6)
		this.puff(actor.x, actor.z)
	}

	onParryEvent(v: unknown, fighter: Option.Option<Fighter>) {
		const at = Option.getOrUndefined(readAtField(v))
		if (Predicate.isUndefined(at)) return
		const mine = this.isMine(fighter)
		this.playAudio('parry', fighter, mine ? 1 : 0.8)
		Option.map(fighter, f => {
			this.cast.triggerEvent(f, 'parry', 0.06)
		})
		this.hold = Number.max(this.hold, mine ? 0.12 : 0.05)
		this.addSlash(at, unit([rx(this.cam.yaw), 0.6, rz(this.cam.yaw)]), 2)
		this.addSlash(at, unit([-rx(this.cam.yaw), 0.6, -rz(this.cam.yaw)]), 2)
		this.spray(at, 12, [0, 0, 0], {col: CREAM, size: 0.2, v: 9})
		this.input.rumble(0.4, 1, 160)
	}

	onBlowEvent(v: unknown) {
		const boss = this.room.world.sim.boss
		const spec = Option.getOrUndefined(boss.b)
		if (Predicate.isUndefined(spec)) return
		const fallbackPos: Vec3 = [boss.x + fx(boss.yaw) * 4.6, 0, boss.z + fz(boss.yaw) * 4.6]
		const longEnd = Option.getOrUndefined(boss.bones.long)?.[8]
		const impactPos: Vec3 = boss.bones.two && v !== 'crush' && Predicate.isNotUndefined(longEnd) ? longEnd : fallbackPos
		const nr = clamp(1.3 - hyp2(this.room.world.sim.me.x - boss.x, this.room.world.sim.me.z - boss.z) / 14)
		this.look.tears.ink(impactPos[0], this.groundAt(impactPos[0], impactPos[2]), impactPos[2], 0.34, 6.5, 1.3)
		if (Predicate.isNotUndefined(spec.arc)) this.playAudio('sweep', Option.some(boss))
		else if (v === 'jab' || v === 'hook' || v === 'shove') this.playAudio('jab', Option.some(boss))
		if (Predicate.isUndefined(spec.arc) && v !== 'shove') {
			this.playAudio('slam', Option.some(boss), v === 'jab' ? 0.6 : 1)
			this.addCrack(impactPos[0], impactPos[2], 7, 2.2)
			this.chunk([impactPos[0], this.groundAt(impactPos[0], impactPos[2]) + 0.2, impactPos[2]], 5, 0.13)
			this.puff(impactPos[0], impactPos[2])
			this.hold = Number.max(this.hold, 0.03)
			this.cam.kick(0, -3.6 * nr, 0)
			this.input.rumble(0.8 * nr, 0.3, 160)
		} else {
			this.cam.kick(rx(boss.yaw) * -1.5 * nr, 0, rz(boss.yaw) * -1.5 * nr)
		}
	}

	onBentEvent(v: unknown) {
		const boss = this.room.world.sim.boss
		const ratio = Predicate.isObject(v) && Predicate.hasProperty(v, 'k') && Predicate.isNumber(v.k) ? v.k : 0.5
		this.playAudio('stone', Option.some(boss), 0.5 + ratio * 0.5)
		this.chunk(partAt(boss.bones, 'body'), 3, 0.2, 4)
	}

	onBrokenEvent() {
		const boss = this.room.world.sim.boss
		this.playAudio('plate', Option.some(boss))
		this.playAudio('dead', Option.none(), 0.5)
		for (const part of ['head', 'body', 'body', 'leg'] as const) this.chunk(partAt(boss.bones, part), 6, 0.3, 7)
		this.puff(boss.x, boss.z, {w: true})
		this.hold = Number.max(this.hold, 0.12)
		this.cam.kick(0, -3, 0)
		this.input.rumble(0.7, 0.3, 220)
	}

	onFinishEvent(v: unknown, fighter: Option.Option<Fighter>) {
		const actor = Option.getOrUndefined(fighter)
		const at = Option.getOrUndefined(readAtField(v))
		if (Predicate.isUndefined(actor) || Predicate.isUndefined(at)) return
		this.playAudio('finish', Option.some(this.room.world.sim.boss))
		this.playAudio('chop', fighter)
		const dir = unit([rx(this.cam.yaw), 0.5, rz(this.cam.yaw)])
		this.addSlash(at, dir, 3.2)
		this.spray(at, 26, dir, {col: INK, size: 0.32, up: 4, v: 12})
		this.tear(at, dir, 220, actor)
		this.hold = Number.max(this.hold, 0.14)
		this.cam.kick(0, -2.5, 0)
		this.input.rumble(1, 1, 260)
	}

	onRisesEvent() {
		const boss = this.room.world.sim.boss
		this.playAudio('heave', Option.some(boss))
		this.playAudio('roar', Option.some(boss), 0.6)
		this.puff(boss.x, boss.z, {w: true})
		this.cam.kick(0, 2, 0)
	}

	onOpenEvent() {
		const boss = this.room.world.sim.boss
		this.playAudio('kneel', Option.some(boss), 0.6)
		for (const part of ['head', 'body', 'leg'] as const) this.chunk(partAt(boss.bones, part), 4, 0.26, 4)
		this.hold = Number.max(this.hold, 0.06)
	}

	onShutEvent() {
		this.playAudio('shut', Option.some(this.room.world.sim.boss))
		this.marks = Array.filter(this.marks, m => m.wait)
	}

	onThudEvent() {
		const boss = this.room.world.sim.boss
		this.playAudio('slam', Option.some(boss), 0.7)
		this.puff(boss.x, boss.z)
		this.cam.kick(0, -2.5, 0)
		this.chunk([boss.x, boss.base + 0.2, boss.z], 4, 0.14)
	}

	onBackEvent(v: unknown) {
		Option.map(readAtField(v), at => {
			const boss = this.room.world.sim.boss
			this.playAudio('slam', Option.some(boss))
			this.playAudio('chop', Option.some(boss))
			this.hold = Number.max(this.hold, 0.12)
			this.spray(at, 18, [0, 0, 0], {col: INK, size: 0.3, v: 10})
			this.tear(at, unit([rx(this.cam.yaw), 0.5, rz(this.cam.yaw)]), 90, this.room.world.sim.me)
			this.cam.kick(0, -3, 0)
		})
	}

	onSlabEvent() {
		const boss = this.room.world.sim.boss
		this.playAudio('plate', Option.some(boss))
		this.chunk([boss.x, boss.base + 2.6, boss.z], 5, 0.3, 5)
	}

	onDeadEvent() {
		const boss = this.room.world.sim.boss
		this.playAudio('finish', Option.some(boss))
		this.playAudio('dead')
		this.hold = 0.5
		this.slowmo = 1.6
		this.chunk([boss.x, boss.base + 2, boss.z], 16, 0.4, 7)
		this.look.tears.all([boss.x, boss.base + 2, boss.z])
		this.spray([boss.x, boss.base + 2.2, boss.z], 60, [0, 0.6, 0], {size: 0.16, up: 6, v: 9})
		this.input.rumble(1, 1, 700)
	}

	onTurningEvent() {
		this.playAudio('plate', Option.some(this.room.world.sim.boss))
		this.hold = 0.2
	}

	onSecondEvent() {
		const boss = this.room.world.sim.boss
		this.playAudio('roar', Option.some(boss))
		this.puff(boss.x, boss.z, {w: true})
		this.look.tears.ink(boss.x, Number.increment(boss.base), boss.z, 0.9, 18, 1.8)
		this.cam.kick(0, 3, 0)
		this.input.rumble(1, 0.4, 600)
	}

	onBeginEvent() {
		const boss = this.room.world.sim.boss
		this.playAudio('roar', Option.some(boss), 0.7)
		this.look.tears.ink(boss.x, 1, boss.z, 0.5, 14, 1.2)
	}

	onAgainEvent() {
		this.cam.reset(Math.PI)
		this.cracks = []
		this.bits = []
		this.marks = []
		this.beat = 0
		this.hud.n = 0
	}

	onComesEvent(fighter: Option.Option<Fighter>) {
		Option.map(fighter, actor => {
			this.look.tears.ink(actor.x, actor.y + 0.6, actor.z, 0.3, 3.2, 1)
			this.puff(actor.x, actor.z, {s: 0.5})
			this.playAudio('kneel', fighter, 0.5)
		})
	}

	onGoneEvent(fighter: Option.Option<Fighter>) {
		Option.map(fighter, actor => {
			this.playAudio('chop', fighter, 0.7)
			this.spray([actor.x, actor.y + 0.8, actor.z], 22, [0, 0, 0], {col: INK, size: 0.26, up: 2, v: 6})
			this.puff(actor.x, actor.z, {s: 0.5})
		})
	}

	onJumpEvent(v: unknown, fighter: Option.Option<Fighter>) {
		Option.map(fighter, actor => {
			const gain = this.isMine(fighter) ? 1 : 0.4
			this.playAudio('jump', fighter, gain)
			if (v === 'jump3' || v === 'long' || v === 'high' || v === 'back') {
				this.puff(actor.x, actor.z, {s: 0.55, t: 0.05, w: true, y: actor.y})
				this.playAudio('swing', fighter, gain * 0.6)
			}
		})
	}

	onHurtEvent(t: string, fighter: Option.Option<Fighter>) {
		Option.map(fighter, actor => {
			const mine = this.isMine(fighter)
			this.playAudio(t, fighter, mine ? 1 : 0.5)
			this.spray([actor.x, actor.y + 1.1, actor.z], 14, [0, 0, 0], {col: RED, size: 0.22, v: 8})
			if (mine) {
				this.hold = Number.max(this.hold, 0.12)
				this.cam.kick(actor.vx * 0.3, 1.6, actor.vz * 0.3)
				this.input.rumble(1, 1, t === 'down' ? 420 : 260)
			}
		})
	}

	onRopeEvent(t: string, fighter: Option.Option<Fighter>) {
		this.playAudio('rope', fighter, 1)
		Option.map(fighter, actor => {
			this.cast.triggerEvent(actor, t === 'pull' ? 'pull' : 'throw', 0)
		})
	}

	onLandEvent(v: unknown, fighter: Option.Option<Fighter>) {
		Option.map(fighter, actor => {
			const gain = this.isMine(fighter) ? 1 : 0.4
			const strength = Predicate.isNumber(v) ? v : 0.4
			this.playAudio('land', fighter, gain * clamp(strength + 0.3))
			if (strength > 0.6) this.puff(actor.x, actor.z, {s: 0.4, t: 0.1, y: actor.y})
		})
	}

	onHopEvent(v: unknown, fighter: Option.Option<Fighter>) {
		Option.map(readAtField(v), at => {
			const gain = this.isMine(fighter) ? 1 : 0.4
			this.playAudio('hop', fighter, gain)
			this.puff(at[0], at[2], {s: 0.45, t: 0.08, w: true, y: at[1]})
		})
	}

	onLinkEvent(v: unknown) {
		if (Predicate.isObject(v) && Predicate.hasProperty(v, 'n') && Predicate.isNumber(v.n)) {
			this.hud.link(v.n)
			this.sound.step = v.n
			this.playAudio('link')
		}
	}

	onLostChainEvent(fighter: Option.Option<Fighter>) {
		this.hud.lose()
		this.playAudio('fizz', fighter, 0.6)
	}

	onGroundEvent(v: unknown, who: unknown) {
		Option.map(readPoint3(who), tile => {
			this.playAudio('slam', Option.some(tile), 0.8)
			this.playAudio('plate', Option.some(tile))
			if (v !== 'cracked') {
				this.chunk([tile.x, tile.y + 0.4, tile.z], 14, 0.3, 6)
				this.cam.kick(0, -4, 0)
				this.hold = Number.max(this.hold, 0.08)
			}
		})
	}

	onBreakEvent(who: unknown) {
		Option.map(readPoint3(who), stub => {
			this.playAudio('slam', Option.some(stub))
			this.playAudio('plate', Option.some(stub))
			this.chunk([stub.x, stub.y + 1.6, stub.z], 16, 0.34, 7)
			this.addCrack(stub.x, stub.z, 9, 3)
			this.hold = 0.12
			this.cam.kick(0, -4, 0)
		})
	}

	private drainEvents() {
		if (this.room.world.sim.lesson === 3 && this.room.world.sim.o.learn && !this.isStill && !this.learnedSaved) {
			this.learnedSaved = true
			remember('doorman')
		}
		for (const ev of this.room.world.events) {
			const fighter = ev.who instanceof Fighter ? Option.some(ev.who) : Option.none<Fighter>()
			const handler = EVENT_HANDLERS[ev.t]
			if (Predicate.isNotUndefined(handler)) handler(this, ev, fighter)
			else this.playAudio(ev.t, fighter, this.isMine(fighter) ? 1 : 0.4)
		}
		this.room.world.events.length = 0
	}

	private music(dt: number) {
		if (this.isStill || !this.sound.isOpen) return
		const boss = this.room.world.sim.boss
		if (!boss.alive || boss.s === 'wait' || this.room.world.sim.lost) {
			this.bar += dt
			if (this.bar > 2) {
				this.bar = 0
				this.sound.play('low', 0.5)
			}
			return
		}
		this.beat += dt * (boss.face === 2 ? 2.35 : 1.8)
		const n = Math.floor(this.beat * 2)
		if (n === this.bar) return
		this.bar = n
		const p = n % 16
		const first = [1, 0, 0, 0.5, 0, 0, 0.8, 0, 1, 0, 0.4, 0, 0, 0.6, 0, 0] as const
		const second = [1, 0, 0.5, 0.7, 0, 0.6, 0.9, 0, 1, 0.4, 0, 0.8, 0.5, 0, 0.9, 0.6] as const
		const g = ((boss.face === 2 ? second : first)[p] ?? 0) * (boss.open > 0 ? 0.5 : 1)
		if (g > 0) this.sound.play('drum', g * 0.55)
		if (p % 4 === 2) this.sound.play('rim', 0.5)
		if (p === 0) this.sound.play('low', 0.8)
	}

	// Said to the fighter at once: a press between two steps of the rules, or while the picture holds still, is not lost.
	private act(press: Press, stick: {readonly mx: number; readonly mz: number}) {
		const me = this.room.world.sim.me
		if (press.button === 'lock') {
			this.playAudio(this.cam.toggle(this.room.world.sim, me) === 'on' ? 'clean' : 'dry', Option.none(), 0.5)
			return
		}
		const side = Option.match(press.stroke, {
			onNone: Function.constant(0),
			onSome: way => (way === 'right' ? 1 : 0) - (way === 'left' ? 1 : 0)
		})
		const isHeld = press.isHeld || Option.contains(press.stroke, 'down')
		const jump = press.isHeld ? ('rope' as const) : ('jump' as const)
		const other = press.button === 'dodge' ? ('dodge' as const) : jump
		const action: ActionKind = press.button === 'hit' ? meaning(this.room.world.sim, me, {...stick, isHeld}) : other
		me[press.amend ? 'amend' : 'press'](
			action,
			side === 0 ? {} : {aim: [side * rx(this.cam.yaw), side * rz(this.cam.yaw)]}
		)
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
			if (this.cam.flick(sim, sim.me, flick)) this.playAudio('clean', Option.none(), 0.5)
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
		if (pressedCount > 0 && this.hold > 0 && this.hold < 0.05 && !this.room.world.sim.won) this.hold = 0
		const afterHold = this.hold > 0 ? 0 : dt
		if (this.hold > 0) this.hold -= dt
		const d = this.slowmo > 0 ? afterHold * 0.3 : afterHold
		if (this.slowmo > 0) this.slowmo -= dt
		return d
	}

	private maybeRestartFight(pressedCount: number) {
		const sim = this.room.world.sim
		if (this.room.world.isOnline || sim.endT <= 0) return
		if (sim.endT <= (sim.won ? 6 : 2) && (sim.endT <= (sim.won ? 3 : 1.1) || pressedCount === 0)) return
		this.look.tears.flood(sim.boss.x, sim.boss.z)
		sim.start()
		if (this.learnedSaved) sim.lesson = 3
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
		const d = this.advanceFrameDt(dt, inputState.pressedCount)
		this.maybeRestartFight(inputState.pressedCount)
		if (d > 0) this.room.step(d, inputState.fighterInput)
		if (Array.isArrayNonEmpty(this.room.world.events)) this.drainEvents()
		this.cam.step(d > 0 ? dt : dt * 0.25, this.room.world.sim, this.room.world.sim.me, inputState.look, this.tall)
		this.music(dt)
	}

	private drawSwoosh(samples: readonly TrailSample[], cols: readonly Vec3[], strips: number, inner: number) {
		if (samples.length < 3) return
		const segs = 14
		for (const k of Array.makeBy(strips, Function.identity)) {
			const phase = Math.sin(k * 12.9 + 4) * 0.5 + 0.5
			const u = inner + ((1 - inner) * (k + 0.5)) / strips
			const end = 1 - phase * 0.6
			const w = ((1 - inner) / strips) * (0.32 + 0.3 * (Math.sin(k * 7.7) * 0.5 + 0.5))
			const col = cols[k % cols.length] ?? CREAM
			const prev = MutableRef.make<Option.Option<readonly [Vec3, Vec3]>>(Option.none())
			for (const i of Array.makeBy(Number.increment(segs), Function.identity)) {
				const s = i / segs
				const [c, r] = sampleSwoosh(samples, s * end)
				const ww = w * (1 - s)
				const a = add(c, r, u - ww)
				const b = add(c, r, u + ww)
				Option.map(MutableRef.get(prev), last => {
					this.look.parts.tri(last[0], last[1], a, col)
					this.look.parts.tri(last[1], b, a, col)
				})
				MutableRef.set(prev, Option.some(Tuple.make(a, b)))
			}
		}
	}

	private isStoneAt(x: number, y: number, z: number) {
		if (Math.abs(x) < HALF && Math.abs(z) < HALF) return this.groundAt(x, z) > y
		return Array.some(
			this.room.world.sim.o.place.site,
			p => p.use === 'rail' && Math.abs(x - p.x) < p.w && Math.abs(y - p.y) < p.h && Math.abs(z - p.z) < p.d
		)
	}

	private isCameraOccluded() {
		if (Option.isSome(this.viewOverride)) return false
		const me = this.room.world.sim.me
		return Array.some([0.2, 0.8] as const, heightOffset =>
			Array.some(Array.range(1, 19), i => {
				const f = i / 20
				const x = lerp(me.x, this.cam.x, f)
				const z = lerp(me.z, this.cam.z, f)
				return this.isStoneAt(x, lerp(me.y + heightOffset, this.cam.y, f), z)
			})
		)
	}

	private stubLowTarget(s: Stub) {
		const me: Fighter = this.room.world.sim.me
		const sx: number = s.x
		const sz: number = s.z
		const ex = sx - this.cam.x
		const ez = sz - this.cam.z
		const px = this.room.world.sim.me.x - this.cam.x
		const pz = this.room.world.sim.me.z - this.cam.z
		const pl = positiveOr(hyp2(px, pz), 1)
		const al = (ex * px + ez * pz) / pl
		const sd = Math.abs(ex * pz - ez * px) / pl
		if (me.y > s.h - 0.4 && Math.abs(me.x - sx) < s.w + 0.5 && Math.abs(me.z - sz) < s.w + 0.5) return 1
		if ((me.y < s.h + 0.5 && al > -1.5 && al < pl - 0.6 && sd < 1.9) || hyp2(ex, ez) < 3.8) return 0.09
		const bx = this.room.world.sim.boss.x - this.cam.x
		const bz = this.room.world.sim.boss.z - this.cam.z
		const bl = positiveOr(hyp2(bx, bz), 1)
		const ab = (ex * bx + ez * bz) / bl
		return Option.isSome(this.cam.lock) &&
			ab > 0 &&
			ab < bl - 0.5 &&
			Math.abs(ex * bz - ez * bx) / bl < 2 &&
			this.room.world.sim.me.y < 2
			? 0.3
			: 1
	}

	private drawStubs(dt: number) {
		const stepDt = dt > 0 ? dt : 0.016
		for (const s of this.room.world.sim.stubs) {
			const low = this.stubLowTarget(s)
			s.keep = Number.max(0, s.keep - dt)
			if (low < 1) {
				s.keep = 1.2
				s.low = Number.min(low, s.low)
			} else if (s.keep <= 0) {
				s.low = 1
			}
			s.show = damp(s.show, s.low, 14, stepDt)
			const fullH = s.tall * s.show
			const halfH = fullH / 2
			this.look.parts.box([s.x, s.y + halfH - 0.2, s.z], X_AXIS, Y_AXIS, Z_AXIS, s.w, halfH + 0.2, s.w, K.concrete)
			if (s.tall > 1) {
				this.look.parts.box(
					[s.x, s.y + fullH - 0.12 * s.show, s.z],
					X_AXIS,
					Y_AXIS,
					Z_AXIS,
					s.w + 0.12,
					0.12 * s.show,
					s.w + 0.12,
					K.concrete
				)
			}
		}
	}

	private drawHeroRope(p: Fighter, leftHand: Vec3) {
		const rope = Option.getOrUndefined(p.rope)
		if (p.s !== 'rope' || Predicate.isUndefined(rope)) return
		if (Predicate.isNotUndefined(rope.who) && p.t >= 0.2) return
		if (Predicate.isNotUndefined(rope.who)) {
			rope.x = rope.who.x
			rope.y = Number.increment(rope.who.y)
			rope.z = rope.who.z
		}
		const kk = clamp(p.t / 0.06)
		const endPt: Vec3 = [lerp(leftHand[0], rope.x, kk), lerp(leftHand[1], rope.y, kk), lerp(leftHand[2], rope.z, kk)]
		this.look.parts.seg(leftHand, endPt, 0.022, 0.022, K.black)
		this.look.parts.ball(endPt, 0.09, 0.09, 0.09, K.steel)
	}

	private updateHeroTrail(idx: number, kept: readonly TrailSample[], dt: number) {
		const p = this.room.world.sim.people[idx]
		const actor = this.cast.heroAt(idx)
		if (Predicate.isUndefined(p) || Predicate.isUndefined(actor)) return kept
		if (p.foot > 0) {
			p.foot = 0
			if (p === this.room.world.sim.me && p.ground) this.playAudio('foot', Option.some(p))
		}
		this.drawHeroRope(p, actor.fig.pt.left)
		const moveActive = Option.contains(p.k, 'plunge')
			? p.vy < 0
			: Option.exists(p.m, m => p.t > m.on[0] - 0.01 && p.t < m.on[1] + 0.03)
		const next =
			p.s === 'move' && moveActive && dt > 0
				? [...kept, {c: actor.chest, t: this.room.world.sim.time, tip: actor.tipAt}]
				: kept
		this.drawSwoosh(next, idx > 0 ? MATE_COLS : HERO_COLS, idx > 0 ? 4 : 6, idx > 0 ? 0.6 : 0.35)
		return next
	}

	private updateBossTrail(kept: readonly TrailSample[], dt: number) {
		const next =
			dt > 0 &&
			this.room.world.sim.boss.s === 'blow' &&
			Option.exists(
				this.room.world.sim.boss.b,
				b =>
					this.room.world.sim.boss.t > b.tell - 0.07 &&
					this.room.world.sim.boss.t < b.tell + b.dur + 0.03 &&
					Predicate.isUndefined(b.speed)
			)
				? [...kept, {c: this.cast.giant.chest, t: this.room.world.sim.time, tip: this.cast.giant.tip}]
				: kept
		this.drawSwoosh(next, BIG_COLS, 7, 0.4)
		return next
	}

	private updateShadeTrail(shadeIdx: number, kept: readonly TrailSample[], dt: number) {
		const foe = this.room.world.sim.foes[shadeIdx]
		const actor = this.cast.shades[shadeIdx]
		if (Predicate.isUndefined(foe) || actor?.fig.visible !== true) return kept
		const next =
			dt > 0 &&
			foe.s === 'move' &&
			foe.wind <= 0 &&
			Option.exists(foe.m, m => foe.t > m.on[0] - 0.01 && foe.t < m.on[1] + 0.03)
				? [...kept, {c: actor.chest, t: this.room.world.sim.time, tip: actor.tipAt}]
				: kept
		this.drawSwoosh(next, BIG_COLS, 4, 0.5)
		return next
	}

	private updateTrailSlot(list: readonly TrailSample[], idx: number, dt: number) {
		const kept = Array.filter(list, s => this.room.world.sim.time - s.t <= (idx === 12 ? 0.12 : 0.1))
		if (idx === 12) return this.updateBossTrail(kept, dt)
		if (idx < this.room.world.sim.people.length) return this.updateHeroTrail(idx, kept, dt)
		if (idx >= 8 && idx - 8 < this.room.world.sim.foes.length) return this.updateShadeTrail(idx - 8, kept, dt)
		return kept
	}

	private drawGroundWeapons() {
		for (const item of this.room.world.sim.items) {
			Option.map(item.k, k => {
				const near =
					hyp2(item.x - this.room.world.sim.me.x, item.z - this.room.world.sim.me.z) < 1.6 &&
					this.room.world.sim.me.ground
				const a = item.id * 1.3
				drawWeapon(
					this.look.parts,
					k,
					[item.x, item.y + (near ? 0.55 : 0.1), item.z],
					unit([Math.cos(a) * 0.75, near ? 0.65 : 0.42, Math.sin(a) * 0.75]),
					[-Math.sin(a), 0, Math.cos(a)],
					WEAPON_BY_ID[k].long
				)
			})
		}
		for (const sw of this.room.world.sim.swaps) {
			Option.map(sw.at, pos => {
				const a = this.room.world.sim.time * 16
				drawWeapon(
					this.look.parts,
					sw.k,
					pos,
					[Math.cos(a) * fx(this.cam.yaw), Math.sin(a), Math.cos(a) * fz(this.cam.yaw)],
					[rx(this.cam.yaw), 0, rz(this.cam.yaw)],
					1.2
				)
			})
		}
	}

	private drawParryBall(dt: number, camPos: Vec3) {
		const ball = Option.getOrUndefined(this.room.world.sim.ball)
		if (Predicate.isNotUndefined(ball)) {
			const a = this.room.world.sim.time * 14
			this.look.parts.box(
				ball.at,
				[Math.cos(a), 0, Math.sin(a)],
				Y_AXIS,
				[-Math.sin(a), 0, Math.cos(a)],
				0.24,
				0.3,
				0.2,
				K.concrete
			)
			if (dt > 0) this.trailBall = Array.takeRight([...this.trailBall, ball.at], 9)
		} else if (Array.isReadonlyArrayNonEmpty(this.trailBall)) {
			this.trailBall = Array.drop(this.trailBall, 1)
		}
		for (const i of Array.range(1, Number.decrement(this.trailBall.length))) {
			const a = this.trailBall[Number.decrement(i)]
			const b = this.trailBall[i]
			if (Predicate.isNotUndefined(a) && Predicate.isNotUndefined(b)) {
				const n = unit(cross(sub(b, a), sub(a, camPos)))
				const w0 = (0.24 * Number.decrement(i)) / 9
				const w1 = (0.24 * i) / 9
				this.look.parts.tri(add(a, n, w0), add(b, n, w1), add(b, n, -w1), RED)
				this.look.parts.tri(add(a, n, w0), add(b, n, -w1), add(a, n, -w0), RED)
			}
		}
	}

	private drawMarks(dt: number, camPos: Vec3) {
		for (const m of this.marks) {
			m.t += dt
			const baseAt = this.placeMark(m)
			const p = add(baseAt, unit(sub(camPos, baseAt)), 0.12)
			const n = unit(cross(m.dir, sub(p, camPos)))
			const l = m.wait ? 0.42 : 0.5
			const w = m.wait ? 0.035 : 0.075
			const col = m.wait ? INK : RED
			this.look.parts.tri(add(p, m.dir, l), add(p, n, w), add(p, n, -w), col)
			this.look.parts.tri(add(p, m.dir, -l), add(p, n, w), add(p, n, -w), col)
		}
	}

	private renderBit(b: Bit, camPos: Vec3) {
		if (b.solid) {
			const z = b.s * clamp((b.l - b.t) * 2)
			const axis: Vec3 = [Math.cos(b.g), 0, Math.sin(b.g)]
			this.look.parts.box(b.p, axis, Y_AXIS, cross(axis, Y_AXIS), z * 0.6, z * 0.3, z * 0.45, K.concrete)
			return
		}
		if (b.gay) {
			const a = b.a + b.t * 5
			const e = b.a * 3 + b.t * 4
			const z = b.s * clamp((b.l - b.t) * 2)
			const q: Vec3 = [Math.cos(a) * z, Math.sin(a) * z * 0.5, Math.sin(a) * z]
			const wv: Vec3 = [
				-Math.sin(a) * Math.cos(e) * z * 0.42,
				Math.sin(e) * z * 0.42,
				Math.cos(a) * Math.cos(e) * z * 0.42
			]
			this.look.parts.tri(sub(b.p, q), add(b.p, wv), add(b.p, q), b.k)
			this.look.parts.tri(sub(b.p, q), add(b.p, q), sub(b.p, wv), b.k)
			return
		}
		const d = unit(b.v)
		const kk = 1 - b.t / b.l
		const s = unit(cross(d, sub(b.p, camPos)))
		this.look.parts.tri(add(b.p, d, b.s * 1.6 * kk), add(b.p, s, b.s * 0.28 * kk), add(b.p, s, -b.s * 0.28 * kk), b.k)
	}

	private drawBits(dt: number, camPos: Vec3) {
		this.bits = Array.filterMap(this.bits, b => {
			if (b.t + dt >= b.l) return Result.failVoid
			const next = advanceBit(b, dt, this.groundAt(b.p[0], b.p[2]) + b.s * 0.3)
			this.renderBit(next, camPos)
			return Result.succeed(next)
		})
	}

	private drawCracks(dt: number) {
		for (const c of this.cracks) {
			c.t += dt
			const progress = clamp(c.t / 0.06)
			for (const line of c.lines) {
				for (const pt of line) pt[1] = this.groundAt(pt[0], pt[2]) + 0.03
				for (const i of Array.makeBy(Number.decrement(line.length), Function.identity)) {
					const a = line[i]
					const b = line[Number.increment(i)]
					if (
						i / 4 <= progress &&
						Predicate.isNotUndefined(a) &&
						Predicate.isNotUndefined(b) &&
						Math.abs(a[1] - b[1]) <= 0.8
					) {
						const d = unit(sub(b, a))
						const s: Vec3 = [d[2], 0, -d[0]]
						const w = 0.045 * (1 - i / 4)
						const v = 0.045 * (1 - Number.increment(i) / 4)
						this.look.parts.tri(add(a, s, w), add(a, s, -w), add(b, s, v), INK)
						this.look.parts.tri(add(a, s, -w), add(b, s, -v), add(b, s, v), INK)
					}
				}
			}
		}
	}

	private drawRings(dt: number) {
		this.rings = Array.filterMap(this.rings, r => {
			const nextT = r.t + dt
			if (nextT >= 0.38) return Result.failVoid
			const kk = nextT / 0.38
			const q = (0.6 + 3.8 * (1 - (1 - kk) ** 2)) * r.s
			const w = 0.28 * (1 - kk) * r.s
			const ringH = r.w ? 0 : w * 1.4
			const y = r.y + 0.05
			for (const j of Array.makeBy(26, Function.identity)) {
				if (r.w || (j * 7) % 5 >= 1) {
					const a = (j / 26) * 6.283
					const b = ((j + 0.8) / 26) * 6.283
					const m = (a + b) / 2
					this.look.parts.tri(
						[r.x + Math.cos(a) * q, y, r.z + Math.sin(a) * q],
						[r.x + Math.cos(b) * q, y, r.z + Math.sin(b) * q],
						[r.x + Math.cos(m) * (q + w * 2), y + ringH, r.z + Math.sin(m) * (q + w * 2)],
						r.w ? CREAM : INK
					)
				}
			}
			return Result.succeed({...r, t: nextT})
		})
	}

	private drawSlashes(dt: number, realDt: number, camPos: Vec3) {
		const stepDt = dt > 0 ? dt : realDt * 0.3
		const lens = [1.5, 0.6, 1.3, 0.5] as const
		this.slashes = Array.filterMap(this.slashes, s => {
			const nextT = s.t + stepDt
			if (nextT >= 0.14) return Result.failVoid
			const kk = 1 - nextT / 0.14
			const e = unit(sub(camPos, s.p))
			const o = add(s.p, e, 0.6)
			const d = unit(sub(s.d, mul(e, dot(s.d, e) * 0.9)))
			const n = unit(cross(d, e))
			for (const i of [0, 1, 2, 3] as const) {
				const isOdd = i % 2 === 1
				const g = isOdd ? n : d
				const q = isOdd ? d : n
				const l = s.n * lens[i] * (0.7 + 0.3 * kk)
				const w = s.n * 0.06 * kk
				const u = i < 2 ? 1 : -1
				this.look.parts.tri(add(o, q, w), add(o, g, l * u), add(o, q, -w), CREAM)
			}
			return Result.succeed({...s, t: nextT})
		})
	}

	private drawHudOverlay(dt: number, realDt: number) {
		this.hud.draw(dt > 0 ? dt : 0.004, this.room.world.sim, at => this.seen(at))
		const lock = Option.isSome(this.viewOverride) ? Option.none<CameraTarget>() : this.cam.lock
		this.hands.draw(
			realDt,
			Option.flatMap(lock, target =>
				Option.map(this.seen(this.lockAt(target)), at => ({size: clamp(130 / at.f, 13, 26), x: at.x, y: at.y}))
			)
		)
	}

	draw(realDt = 1 / 60) {
		const sim = this.room.world.sim
		const slowDt = this.slowmo > 0 ? realDt * 0.3 : realDt
		const dt = this.hold > 0 ? 0 : slowDt

		this.look.followGround(sim.ground)
		this.tint = sim.won ? 1 : damp(this.tint, sim.colour, 3, realDt)
		this.look.assets.colour = 1.14 * this.tint - 0.06
		this.look.assets.wind = 0.3 + 0.7 * this.tint
		this.look.assets.time = sim.time
		this.look.setPool(sim.boss.x, sim.boss.z, 1.9, sim.boss.base)

		const hid = this.isCameraOccluded()
		this.holeR = damp(this.holeR, hid ? 1.35 : 0, hid ? 14 : 6, realDt)
		this.look.setHole([sim.me.x, sim.me.y, sim.me.z], this.holeR)

		this.look.parts.begin()
		const camPos: Vec3 = Option.match(this.viewOverride, {
			onNone: () => [this.cam.x, this.cam.y, this.cam.z],
			onSome: v => v.pos
		})
		this.drawStubs(dt)
		const selfOffset: Vec3 = [this.room.world.errX, this.room.world.errY, this.room.world.errZ]
		this.cast.update(sim, this.look.parts, dt, sim.time, {x: camPos[0], y: camPos[1], z: camPos[2]}, selfOffset)
		this.trails = Array.map(this.trails, (list, idx) => this.updateTrailSlot(list, idx, dt))
		this.drawGroundWeapons()
		this.drawParryBall(dt, camPos)
		this.drawMarks(dt, camPos)
		this.drawBits(dt, camPos)
		this.drawCracks(dt)
		this.drawRings(dt)
		this.drawSlashes(dt, realDt, camPos)
		this.look.parts.end()
		this.look.tears.step(realDt)

		const aimPitch = this.cam.aimValue
		const cosAim = Math.cos(aimPitch)
		const camX = this.cam.x + this.cam.kx * 0.1
		const camY = this.cam.y + this.cam.ky * 0.1
		const camZ = this.cam.z + this.cam.kz * 0.1
		const view = Option.match(this.viewOverride, {
			onNone: () => ({
				aimX: camX + fx(this.cam.yaw) * cosAim,
				aimY: camY + Math.sin(aimPitch),
				aimZ: camZ + fz(this.cam.yaw) * cosAim,
				fov: this.cam.fov,
				x: camX,
				y: camY,
				z: camZ
			}),
			onSome: v => ({aimX: v.aim[0], aimY: v.aim[1], aimZ: v.aim[2], fov: 50, x: v.pos[0], y: v.pos[1], z: v.pos[2]})
		})
		this.look.render(view, this.cast)
		this.drawHudOverlay(dt, realDt)
		return true
	}

	run(seconds: number) {
		const steps = Number.max(1, Number.round(seconds / STEP, 0))
		for (const _ of Array.makeBy(steps, Function.identity)) this.step(STEP)
	}

	dispose() {
		this.stop()
		this.cast.dispose()
		this.look.dispose()
	}
}
