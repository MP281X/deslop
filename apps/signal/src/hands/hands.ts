import {Array, Function, Number, Effect, MutableHashMap, Option, Result, pipe} from 'effect'

import {Aim} from './aim.ts'
import {Asks} from './asks.ts'
import {makeBrush} from './brush.ts'
import type {Brush} from './brush.ts'
import {chalkSheet, Signs} from './chalk.ts'
import chalkCode from './chalk.wgsl?raw'
import {company, dangers} from './company.ts'
import {Cord, CordStrokes} from './cord.ts'
import type {Held} from './cord.ts'
import cordCode from './cord.wgsl?raw'
import {feel} from './feel.ts'
import {Grab} from './grab.ts'
import {Input} from './input.ts'
import {Lens} from './lens.ts'
import {Marks, heldOf, livesOf} from './marks.ts'
import {Press} from './presses.ts'
import type {Change} from './presses.ts'
import strokeCode from './stroke.wgsl?raw'
import {STROKE_ROOM, Strokes} from './strokes.ts'
import type {Dot} from './strokes.ts'
import {heroOf, shiftOf} from './subject.ts'
import type {Standing} from './subject.ts'
import {Touch} from './touch.ts'
import {isWithin} from './tracking.ts'
import type {Waiting} from './waiting.ts'

// All a player does, and all that is written over the picture for it, behind one door.
import {dyesOf} from '#figure/dyes.ts'
import {Ink} from '#menu/ink.ts'
import {hand} from '#menu/settings.ts'
import type {GlassPassInfo} from '#render/engine.ts'
import type {Fighter} from '#rules/fighter.ts'
import type {Land} from '#rules/land.ts'
import {Vec} from '#rules/vector.ts'
import {ACTORS, ActorInput, FRIENDS, LAND, Word} from '#rules/wire.ts'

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
				onto: 'label',
				parts: [4, 4],
				room: 96,
				shared: 4,
				step: 'instance'
			}),
			cord: makeBrush({
				...shared,
				code: ink + cordCode,
				corners: 1,
				name: 'cord',
				onto: 'rope',
				parts: [3, 1, 4],
				room: 24_576,
				shared: 16,
				step: 'vertex'
			}),
			stroke: makeBrush({
				...shared,
				code: ink + strokeCode,
				corners: 26,
				name: 'stroke',
				onto: 'label',
				parts: [4, 4, 4, 4],
				room: STROKE_ROOM,
				shared: 4,
				step: 'instance'
			})
		},
		{concurrency: 'unbounded'}
	)
})

export class Hands {
	private aim = Option.none<Aim>()
	private readonly asks: Asks
	private readonly canvas: HTMLCanvasElement
	private readonly cords = MutableHashMap.empty<number, Cord>()
	private readonly input: Input
	private readonly glass = new Float32Array(4)
	private readonly grab: Grab
	private readonly asked = new ActorInput()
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
		this.asks = new Asks(this.touch)
		this.marks = new Marks(this.touch, this.strokes.marks)
		this.grab = new Grab(() => this.touch.glass.edges)
		this.input = new Input({
			canvas: options.canvas,
			grab: this.grab,
			on: change => {
				this.press(change)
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
		this.input.mouse.lock()
	}
	release() {
		this.input.release()
		this.leave()
	}
	// Only the ends of what he holds are still said.
	leave() {
		this.asks.leave()
	}
	get device() {
		return this.input.controls.device
	}
	get edges() {
		return this.touch.glass.edges
	}
	menuBottom = 0
	adopt(waiting: Waiting) {
		this.input.adopt(waiting)
	}
	private press(change: Change) {
		if (this.asks.press(change)) return
		if (change.press === Press.Hook) {
			if (change.hold === 'pressed') this.throw(this.grab.press())
			else this.lets(change)
		} else if (change.press === Press.Dodge && change.hold === 'pressed') {
			const stick: Dot = this.input.controls.stick
			const relative = Math.hypot(stick.x, stick.y) > 0.1 ? Math.atan2(stick.x, stick.y) : Math.PI
			this.asks.say(Word.Dodge, {way: this.viewYaw - relative})
		}
	}

	// The thumb leaves the rope: it lets go, or jumps or dashes off it if it flicks.
	private lets(change: Change) {
		Option.map(change.flick, way => {
			if (Math.abs(way) < feel.fight.up) this.asks.say(Word.Jump)
			else this.asks.say(Word.Dodge, {way: this.viewYaw - way})
		})
		if (this.grab.lifts({asks: change.hold === 'released' && Option.isNone(change.flick)})) this.asks.say(Word.Loose)
	}

	// Once a picture, before the steps of it. Resolve dodge headings at gesture recognition before camera turn.
	tick(at: number, ms: number, yaw: number) {
		this.viewYaw = yaw
		this.input.tick(at, ms)
		this.throw(this.grab.retry(performance.now()))
		const heard = this.touch.glass.hear()
		for (const said of heard) this.marks.hear(said, at)
		for (const said of heard) {
			this.asks.say(said.word, {held: said.at - said.born, way: this.viewYaw - said.way})
		}
		const turn = this.input.controls.look()
		if (hand.atlas) {
			this.leave()
			return {held: false, pick: -1, toggle: false, wheel: 0, x: 0, y: 0}
		}
		const pace = 2 ** ((hand.camera - 0.5) * 2.6)
		return {...turn, x: turn.x * pace, y: turn.y * pace}
	}

	// What he asks of one step, seen from the view.
	ask(view: {readonly lock: number; readonly yaw: number}) {
		this.viewYaw = view.yaw
		const stick: Dot = hand.atlas ? {x: 0, y: 0} : this.input.controls.stick
		const s = Math.sin(view.yaw)
		const c = Math.cos(view.yaw)
		this.asked.x = s * stick.y - c * stick.x
		this.asked.z = c * stick.y + s * stick.x
		// A friend he is locked on is nobody he fights.
		this.asked.lock = view.lock < FRIENDS ? -1 : view.lock
		if (this.grab.dangles && this.asks.idle) this.asks.say(Word.Loose)
		this.asks.next(this.asked)
		return this.asked
	}

	takeClick() {
		const dry = this.marks.takeRefused() || this.grab.dry
		this.grab.dry = false
		return dry
	}
	private throw(at: ReturnType<Grab['retry']>) {
		Option.map(at, one => {
			if (one.mark.who === LAND) this.asks.say(Word.Bite, {who: one.mark.code})
			else this.asks.say(Word.Hook, {who: one.mark.who})
			if (one.tapped) this.asks.say(Word.Loose)
		})
	}

	// Last thing in the picture.
	draw(pass: GPURenderPassEncoder, brushes: Brushes, view: Float32Array<ArrayBuffer>, scene: Scene) {
		const lens = new Lens(
			{...this.edges, corner: this.edges.top, top: Number.max(this.menuBottom, this.edges.top)},
			view
		)
		const how = {at: scene.at, quiet: this.device !== 'touch', still: this.motion.matches}
		this.ropes(scene, lens, how)
		const scale = this.canvas.clientWidth > 0 ? this.canvas.width / this.canvas.clientWidth : devicePixelRatio
		this.glass.set([
			lens.wide,
			lens.high,
			scale > 0 ? scale : 1,
			pipe(
				heroOf(scene.standing),
				Option.flatMap(one => dyesOf(one.colour)),
				Option.match({onNone: Function.constant(0), onSome: dyes => dyes.main})
			)
		])
		this.lockTargets = Option.match(scene.player, {
			onNone: () => [],
			onSome: player =>
				Array.filterMap(scene.visible, one => {
					if (one.nth === 0 || one.body.dead || one.ink >= 0.6 || player.me.dead || !isWithin(player.me, one.body)) {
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
			this.input.controls.ran(player.me.hurry)
			this.grab.see(player.me, this.aimOf(player), {
				lock: scene.lock,
				wish:
					Math.hypot(this.asked.x, this.asked.z) > 0.1
						? Option.some(Math.atan2(this.asked.x, this.asked.z))
						: Option.none(),
				yaw: scene.eye.yaw
			})
			this.strokes.chalk.put(this.grab.button(player.me, how), scene.at)
			this.marks.see(player.me, scene.at)
		})
		const sheet = {...how, ...livesOf(scene.visible, scene.lock), held: heldOf(scene.standing, scene.lock), lens}
		this.marks.write(sheet)
		company(this.strokes.marks, lens, scene.standing)
		const key = Option.flatMap(scene.player, player => {
			dangers(this.strokes.marks, lens, {me: player.me, standing: scene.standing})
			const sign = this.grab.sign(player.me, {lens, quiet: how.quiet, strokes: this.strokes.marks})
			this.marks.dash(player.me, sheet)
			this.marks.foam(player.me, lens, scene.eye.at)
			return sign
		})
		this.marks.labels(sheet)
		this.strokes.chalk.write(scene.at, {key: Option.filter(key, () => this.device === 'keys'), still: how.still})
		brushes.stroke.draw(pass, this.strokes.marks, this.glass)
		brushes.cord.draw(pass, this.strokes.cords, view)
		brushes.chalk.draw(pass, this.strokes.chalk, this.glass)
		this.strokes.chalk.count = 0
	}

	private pickEnemy(at: {readonly x: number; readonly y: number}) {
		const best = Array.reduce(this.lockTargets, {distance: feel.lock.touch, slot: -1}, (chosen, target) => {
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

	private ropes(scene: Scene, lens: Lens, how: {readonly still: boolean}) {
		this.strokes.cords.begin(lens, scene.eye.at, how)
		for (const one of scene.standing) {
			pipe(
				this.cords,
				MutableHashMap.get(one.nth),
				Option.orElse(() => (one.body.hook.taut ? Option.some(new Cord(one.nth)) : Option.none())),
				Option.map(rope => {
					const who: number = one.body.hook.who
					const target =
						one.body.hook.taut && who >= 0 && who < ACTORS
							? pipe(
									scene.standing,
									Array.findFirst(other => other.body.slot === who),
									Option.map(other => ({
										at: this.anchor.set(other.body.rig.chest.at).add(shiftOf(other)),
										deep: 0.2 * other.body.k
									}))
								)
							: Option.none<Held>()
					rope.step(one.body, shiftOf(one), scene.seconds, target)
					this.strokes.cords.add(rope, one.colour)
					if (rope.live > 0 || rope.grip > 0) MutableHashMap.set(this.cords, one.nth, rope)
					else MutableHashMap.remove(this.cords, one.nth)
				})
			)
		}
	}
}
