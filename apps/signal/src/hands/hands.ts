import {Array, Function, Number, Effect, MutableHashMap, Option, Result, pipe} from 'effect'

import {Aim} from './aim.ts'
import {makeBrush} from './brush.ts'
import type {Brush} from './brush.ts'
import {chalkSheet, Signs} from './chalk.ts'
import chalkCode from './chalk.wgsl?raw'
import {company} from './company.ts'
import {Cord, CordStrokes} from './cord.ts'
import cordCode from './cord.wgsl?raw'
import {Grab, visible} from './grab.ts'
import {Input, Press} from './input.ts'
import {Lens} from './lens.ts'
import {Marks, livesOf} from './marks.ts'
import strokeCode from './stroke.wgsl?raw'
import {STROKE_ROOM, Strokes} from './strokes.ts'
import {shiftOf} from './subject.ts'
import type {Standing} from './subject.ts'
import {Touch} from './touch.ts'
import type {Waiting} from './waiting.ts'

// All a player does, and all that is written over the picture for it, behind one door.
import {dyesOf} from '#figure/dyes.ts'
import {Ink} from '#menu/ink.ts'
import {hand} from '#menu/settings.ts'
import type {GlassPassInfo} from '#render/engine.ts'
import type {Fighter} from '#rules/fighter.ts'
import type {Land} from '#rules/land.ts'
import {Vec} from '#rules/vector.ts'
import {ACTORS, ActorInput, FRIENDS, Word} from '#rules/wire.ts'

// Points from an enemy's chest-to-head segment within which a touch tap locks on.
const LOCK_TOUCH = 64
// Metres within which an enemy can be locked on.
const LOCK_RANGE = 14

type LockTarget = {
	readonly ax: number
	readonly ay: number
	readonly bx: number
	readonly by: number
	readonly slot: number
}

function segmentDistance(at: {readonly x: number; readonly y: number}, seg: LockTarget) {
	const dx = seg.bx - seg.ax
	const dy = seg.by - seg.ay
	const lenSq = dx * dx + dy * dy
	const t =
		lenSq > 1e-4 ? Number.clamp(((at.x - seg.ax) * dx + (at.y - seg.ay) * dy) / lenSq, {maximum: 1, minimum: 0}) : 0
	return Math.hypot(at.x - (seg.ax + dx * t), at.y - (seg.ay + dy * t))
}

// The finger a button or a key is.
const STILL = 100

// What he asks of the next steps, one a step. Dodge headings are fixed at recognition.
type Asked = {readonly held: number; readonly way: number; readonly who: number; readonly word: number}

export type Player = {
	readonly foe: (slot: number) => Option.Option<Fighter>
	readonly land: Land
	readonly me: Fighter
	readonly untilRise: number
}

export type Brushes = {readonly chalk: Brush; readonly cord: Brush; readonly stroke: Brush}

export type Scene = {
	readonly at: number
	// Pitch is above 0 when he looks up.
	readonly eye: {readonly at: Vec; readonly pitch: number; readonly yaw: number}
	// The slot of whom he is locked to, or -1.
	readonly lock: number
	readonly player: Option.Option<Player>
	// Since the last picture.
	readonly seconds: number

	readonly standing: readonly Standing[]
	readonly visible: readonly Standing[]
}

export const makeBrushes = Effect.fn('Hands.makeBrushes')(function* (device: GPUDevice, glass: GlassPassInfo) {
	const shared = {device, glass}
	const ink = `const BLACK = ${Ink.Black}u; const BONE = ${Ink.Bone}u; const RED = ${Ink.Red}u;
	fn pigment(tone: u32) -> vec3f { return unpack4x8unorm(tone).zyx; }
	`
	return yield* Effect.all(
		{
			chalk: makeBrush({
				...shared,
				art: chalkSheet(),
				code: chalkCode,
				corners: 4,
				name: 'chalk',
				parts: [4, 4],
				room: 96,
				shared: 4,
				solid: false,
				step: 'instance'
			}),
			cord: makeBrush({
				...shared,
				code: ink + cordCode,
				corners: 1,
				name: 'cord',
				parts: [3, 1, 4],
				room: 5120,
				shared: 16,
				solid: true,
				step: 'vertex'
			}),
			stroke: makeBrush({
				...shared,
				code: ink + strokeCode,
				corners: 26,
				name: 'stroke',
				parts: [4, 4, 4, 4],
				room: STROKE_ROOM,
				shared: 4,
				solid: false,
				step: 'instance'
			})
		},
		{concurrency: 'unbounded'}
	)
})

export class Hands {
	private aim = Option.none<Aim>()
	private asked: readonly Asked[] = []
	private readonly canvas: HTMLCanvasElement
	private readonly cords = MutableHashMap.empty<number, Cord>()
	private readonly ears: Input
	private readonly glass = new Float32Array(4)
	private readonly grab: Grab
	private readonly input = new ActorInput()
	private lockTargets: readonly LockTarget[] = []
	private readonly marks: Marks
	private readonly motion = matchMedia('(prefers-reduced-motion: reduce)')
	private readonly strokes = {chalk: new Signs(), cords: new CordStrokes(), marks: new Strokes()}
	private readonly touch = new Touch()
	private viewYaw = 0

	constructor(options: {
		readonly canvas: HTMLCanvasElement
		readonly run: (effect: Effect.Effect<void>) => void
		readonly screen: HTMLElement
		readonly signal: AbortSignal
	}) {
		this.canvas = options.canvas
		this.marks = new Marks(this.touch, this.strokes.marks)
		this.grab = new Grab(() => this.touch.glass.edges)
		this.ears = new Input({
			canvas: options.canvas,
			grab: this.grab,
			on: (press, how) => {
				this.press(press, how)
			},
			pickEnemy: at => this.pickEnemy(at),
			run: options.run,
			signal: options.signal,
			touch: this.touch
		})
		const watch = new ResizeObserver(entries => {
			Option.map(Array.head(entries), entry => {
				this.touch.resize({
					high: entry.target.clientHeight,
					// Its padding is the room the system needs.
					left: entry.contentRect.x,
					low: entry.target.clientHeight - entry.contentRect.bottom,
					right: entry.target.clientWidth - entry.contentRect.right,
					top: entry.contentRect.y,
					wide: entry.target.clientWidth
				})
			})
		})
		watch.observe(options.screen, {box: 'border-box'})
		options.signal.addEventListener('abort', () => {
			watch.disconnect()
		})
	}

	lockMouse() {
		this.ears.lockMouse()
	}
	release() {
		this.ears.release()
		this.asked = Array.filter(this.asked, next => next.word === Word.Let)
	}
	get device() {
		return this.ears.device
	}
	get edges() {
		return this.touch.glass.edges
	}
	menuBottom = 0
	adopt(waiting: Waiting) {
		this.ears.adopt(waiting)
	}
	private press(press: number, how: {readonly at: number; readonly down: boolean}) {
		if (press === Press.Cut) {
			const point = {at: how.at, id: STILL, x: 0, y: 0}
			if (how.down) this.touch.down({...point, still: true})
			else this.touch.up(point, {lost: false})
		} else if (press === Press.Parry || press === Press.Jump || press === Press.Load) {
			this.action(press, how)
		} else if (press === Press.Dodge && how.down) {
			const stick: Input['stick'] = this.ears.stick
			const relative = Math.hypot(stick.x, stick.y) > 0.1 ? Math.atan2(stick.x, stick.y) : Math.PI
			this.say(Word.Dodge, this.viewYaw - relative)
		} else if (press === Press.Hook) {
			this.hook(how)
		}
	}

	private action(press: number, how: {readonly down: boolean}) {
		if (press === Press.Load) this.say(how.down ? Word.Charge : Word.Heavy)
		else if (how.down) this.say(press === Press.Jump ? Word.Jump : Word.Guard)
		else this.say(Word.Let)
	}
	private say(word: number, way = 0) {
		this.asked = [...this.asked, {held: 0, way, who: -1, word}]
	}

	// Once a picture, before the steps of it. Resolve dodge headings at gesture recognition before camera turn.
	tick(at: number, ms: number, yaw: number) {
		this.viewYaw = yaw
		this.ears.tick(at, ms)
		this.throw(this.grab.retry(performance.now()))
		const heard = this.touch.glass.hear()
		for (const said of heard) this.marks.hear(said, at)
		this.asked = [
			...this.asked,
			...Array.map(heard, said => ({held: said.at - said.born, way: this.viewYaw - said.way, who: -1, word: said.word}))
		]
		const turn = this.ears.look()
		if (hand.atlas) {
			this.asked = Array.filter(this.asked, one => one.word === Word.Let)
			return {held: false, pick: -1, toggle: false, wheel: 0, x: 0, y: 0}
		}
		const pace = 2 ** ((hand.camera - 0.5) * 2.6)
		return {...turn, x: turn.x * pace, y: turn.y * pace}
	}

	// What he asks of one step, seen from the view.
	ask(view: {readonly lock: number; readonly yaw: number}) {
		this.viewYaw = view.yaw
		const stick: Input['stick'] = this.ears.stick
		const s = Math.sin(view.yaw)
		const c = Math.cos(view.yaw)
		this.input.x = hand.atlas ? 0 : s * stick.y - c * stick.x
		this.input.z = hand.atlas ? 0 : c * stick.y + s * stick.x
		this.input.lock = view.lock
		this.input.word = Word.None
		Option.map(Array.head(this.asked), next => {
			this.input.word = next.word
			this.input.held = next.held
			this.input.way = next.way
			this.input.who = next.who
		})
		this.asked = Array.drop(this.asked, 1)
		return this.input
	}

	takeClick() {
		const dry = this.marks.takeRefused() || this.grab.dry
		this.grab.dry = false
		return dry
	}
	private hook(options: {readonly down: boolean}) {
		if (options.down) this.throw(this.grab.press())
		else this.grab.leave()
	}

	private throw(at: Option.Option<number>) {
		Option.map(at, who => {
			this.asked = [...this.asked, {held: 0, way: 0, who, word: Word.Hook}]
		})
	}

	// Last thing in the picture.
	draw(pass: GPURenderPassEncoder, brushes: Brushes, view: Float32Array<ArrayBuffer>, scene: Scene) {
		const lens = new Lens(
			{...this.edges, corner: this.edges.top, top: Number.max(this.menuBottom, this.edges.top)},
			view
		)
		const how = {at: scene.at, quiet: this.ears.quiet, still: this.motion.matches}
		this.ropes(scene, lens)
		const mine = pipe(
			scene.standing,
			Array.findFirst(one => one.nth === 0),
			Option.match({onNone: Function.constant(-1), onSome: one => one.colour})
		)
		const scale = this.canvas.clientWidth > 0 ? this.canvas.width / this.canvas.clientWidth : devicePixelRatio
		this.glass.set([
			lens.wide,
			lens.high,
			scale > 0 ? scale : 1,
			Option.match(dyesOf(mine), {onNone: Function.constant(0), onSome: dyes => dyes.main})
		])
		this.lockTargets = Option.match(scene.player, {
			onNone: () => [],
			onSome: player =>
				Array.filterMap(scene.visible, one => {
					if (
						one.nth <= FRIENDS ||
						one.body.dead ||
						one.ink >= 0.6 ||
						player.me.dead ||
						Math.hypot(one.body.place.x - player.me.place.x, one.body.place.z - player.me.place.z) > LOCK_RANGE
					) {
						return Result.failVoid
					}
					const chest = lens.project(shiftOf(one).add(one.body.rig.chest.at))
					const head = lens.project(shiftOf(one).add(one.body.rig.head.at))
					return chest.far >= 0.3 && head.far >= 0.3
						? Result.succeed({
								ax: chest.x,
								ay: chest.y,
								bx: head.x,
								by: head.y,
								slot: one.body.slot
							} satisfies LockTarget)
						: Result.failVoid
				})
		})
		Option.map(scene.player, player => {
			this.ears.ran(player.me.hurry)
			this.grab.see(player.me, this.aimOf(player), {
				eye: scene.eye.at,
				pitch: scene.eye.pitch,
				shows: (point, options) => visible(lens, point, {...options, quiet: how.quiet}),
				yaw: scene.eye.yaw
			})
			this.strokes.chalk.put(this.grab.button(player.me, how), scene.at)
		})
		const sheet = {...how, ...livesOf(scene.visible, scene.lock), lens}
		Option.map(scene.player, player => {
			this.marks.see(player.me, scene.at)
		})
		this.marks.write(sheet)
		company(this.strokes.marks, lens, scene.standing)
		const key = Option.flatMap(scene.player, player =>
			this.grab.sign(player.me, {lens, standing: scene.standing, strokes: this.strokes.marks})
		)
		Option.map(scene.player, player => {
			this.marks.dash(player.me, sheet)
			this.marks.foam(player.me, lens, scene.eye.at)
		})
		this.marks.labels(sheet)
		this.strokes.chalk.write(scene.at, {key: Option.filter(key, () => this.device === 'keys'), still: how.still})
		brushes.stroke.draw(pass, this.strokes.marks, this.glass)
		brushes.cord.draw(pass, this.strokes.cords, view)
		brushes.chalk.draw(pass, this.strokes.chalk, this.glass)
		this.strokes.chalk.count = 0
	}

	private pickEnemy(at: {readonly x: number; readonly y: number}) {
		const best = Array.reduce(this.lockTargets, {distance: LOCK_TOUCH, slot: -1}, (chosen, target) => {
			const d = segmentDistance(at, target)
			return d <= chosen.distance ? {distance: d, slot: target.slot} : chosen
		})
		return best.slot >= 0 ? Option.some(best.slot) : Option.none<number>()
	}

	private aimOf(player: Player) {
		const aim = pipe(
			this.aim,
			Option.filter(one => one.me === player.me),
			Option.getOrElse(() => new Aim(player.me, player.land, player.foe))
		)
		this.aim = Option.some(aim)
		return aim
	}

	private readonly anchor = new Vec()

	private ropes(scene: Scene, lens: Lens) {
		this.strokes.cords.begin(lens, scene.eye.at)
		for (const one of scene.standing) {
			pipe(
				this.cords,
				MutableHashMap.get(one.nth),
				Option.orElse(() => (one.body.hook.taut ? Option.some(new Cord()) : Option.none())),
				Option.map(rope => {
					const who: number = one.body.hook.who
					const target =
						one.body.hook.taut && who >= 0 && who < ACTORS
							? pipe(
									scene.standing,
									Array.findFirst(other => other.body.slot === who),
									Option.map(other => this.anchor.set(other.body.rig.chest.at).add(shiftOf(other)))
								)
							: Option.none<Vec>()
					rope.step(one.body, shiftOf(one), scene.seconds, target)
					this.strokes.cords.add(rope, one.colour)
					if (rope.live > 0) MutableHashMap.set(this.cords, one.nth, rope)
					else MutableHashMap.remove(this.cords, one.nth)
				})
			)
		}
	}
}
