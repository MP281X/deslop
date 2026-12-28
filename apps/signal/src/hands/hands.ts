import {Array, Function, Number, Effect, MutableHashMap, Predicate, Option, pipe} from 'effect'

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
import {Tops} from './tops.ts'
import {Touch} from './touch.ts'
import type {Waiting} from './waiting.ts'

// All a player does, and all that is written over the picture for it, behind one door.
import {dyesOf} from '#figure/dyes.ts'
import {hand} from '#menu/settings.ts'
import type {GlassPassInfo} from '#render/engine.ts'
import type {Fighter} from '#rules/fighter.ts'
import type {Land} from '#rules/land.ts'
import type {Hold} from '#rules/roofs.ts'
import type {Vec} from '#rules/vector.ts'
import {ActorInput, Word} from '#rules/wire.ts'

// The finger a button or a key is.
const STILL = 100

// What he asks of the next steps, one a step. Its way is seen from the view, 0 ahead and above it to the right.
type Asked = {readonly held: number; readonly hold: Option.Option<Hold>; readonly way: number; readonly word: number}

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
				code: cordCode,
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
				code: strokeCode,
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
	private aim = Option.none<{readonly aim: Aim; readonly me: Fighter}>()
	private asked: readonly Asked[] = []
	private readonly cords = MutableHashMap.empty<number, Cord>()
	private readonly ears: Input
	private readonly glass = new Float32Array(4)
	private readonly grab: Grab
	private readonly input = new ActorInput()
	private readonly marks: Marks
	private readonly motion = matchMedia('(prefers-reduced-motion: reduce)')
	private readonly strokes = {chalk: new Signs(), cords: new CordStrokes(), marks: new Strokes()}
	private readonly tops: Tops
	private readonly touch = new Touch()

	constructor(options: {
		readonly canvas: HTMLCanvasElement
		readonly land: Land
		readonly run: (effect: Effect.Effect<void>) => void
		readonly screen: HTMLElement
		readonly signal: AbortSignal
	}) {
		this.tops = new Tops(options.land)
		this.marks = new Marks(this.touch, this.strokes.marks)
		this.grab = new Grab(() => this.touch.glass.edges)
		this.ears = new Input({
			canvas: options.canvas,
			grab: this.grab,
			on: (press, how) => {
				this.press(press, how)
			},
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

	release() {
		this.ears.release()
		this.asked = Array.filter(this.asked, next => next.word === Word.Let || next.word === Word.Unhook)
	}
	get device() {
		return this.ears.device
	}
	get edges() {
		return this.touch.glass.edges
	}
	menuBottom = 0
	menuCorner = 0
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
			const way = Math.atan2(this.ears.stick.x, this.ears.stick.y)
			this.say(Word.Dodge, Math.hypot(this.ears.stick.x, this.ears.stick.y) > 0.1 ? way : Math.PI)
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
		this.asked = [...this.asked, {held: 0, hold: Option.none(), way, word}]
	}

	// Once a picture, before the steps of it.
	tick(at: number, ms: number) {
		this.ears.tick(at, ms)
		Option.map(this.grab.retry(performance.now()), hold => {
			this.asked = [...this.asked, {held: 0, hold: Option.some(hold), way: 0, word: Word.Hook}]
			if (!this.grab.held) this.say(Word.Unhook)
		})
		const heard = this.touch.glass.hear()
		for (const said of heard) this.marks.hear(said, at)
		this.asked = [
			...this.asked,
			...Array.map(heard, said => ({
				held: said.at - said.born,
				hold: Option.none<Hold>(),
				way: said.way,
				word: said.word
			}))
		]
		const turn = this.ears.look()
		const pace = 2 ** ((hand.camera - 0.5) * 2.6)
		return {...turn, x: turn.x * pace, y: turn.y * pace}
	}

	// What he asks of one step, seen from the view.
	ask(view: {readonly lock: number; readonly yaw: number}) {
		const stick = this.ears.stick
		const s = Math.sin(view.yaw)
		const c = Math.cos(view.yaw)
		this.input.x = s * stick.y - c * stick.x
		this.input.z = c * stick.y + s * stick.x
		this.input.lock = view.lock
		this.input.word = Word.None
		Option.map(Array.head(this.asked), next => {
			this.input.word = next.word
			this.input.held = next.held
			this.input.way = view.yaw - next.way
			Option.map(next.hold, hold => {
				this.input.side = hold.side
				this.input.to.set(hold.to)
				this.input.who = hold.who
			})
		})
		this.asked = Array.drop(this.asked, 1)
		return this.input
	}

	takeClick() {
		const dry = this.grab.dry
		this.grab.dry = false
		return dry
	}
	private hook(options: {readonly down: boolean}) {
		if (options.down) {
			const hold = this.grab.press()
			if (Option.isSome(hold)) this.asked = [...this.asked, {held: 0, hold, way: 0, word: Word.Hook}]
		} else if (this.grab.held) {
			this.grab.leave()
			this.say(Word.Unhook)
		}
	}

	// Last thing in the picture.
	draw(pass: GPURenderPassEncoder, brushes: Brushes, view: Float32Array<ArrayBuffer>, scene: Scene) {
		const lens = new Lens(
			{
				...this.edges,
				corner: Number.max(this.menuCorner, this.edges.top),
				top: Number.max(this.menuBottom, this.edges.top)
			},
			view
		)
		const how = {at: scene.at, quiet: this.ears.quiet, still: this.motion.matches}
		this.ropes(scene, lens)
		const mine = pipe(
			scene.standing,
			Array.findFirst(one => one.nth === 0),
			Option.match({onNone: Function.constant(-1), onSome: one => one.colour})
		)
		this.strokes.cords.dip(mine)
		this.glass.set([
			lens.wide,
			lens.high,
			devicePixelRatio,
			Option.match(dyesOf(mine), {onNone: Function.constant(0), onSome: dyes => dyes.main})
		])
		Option.map(scene.player, player => {
			this.ears.ran(player.me.hurry)
			this.grab.see(player.me, this.aimOf(player), {
				eye: scene.eye.at,
				now: scene.at,
				pitch: scene.eye.pitch,
				shows: (point, options) => visible(lens, point, {...options, quiet: how.quiet}),
				yaw: scene.eye.yaw
			})
			this.grab.write(player.me, lens, how, this.strokes)
		})
		this.marks.write({...how, ...livesOf(scene.visible, scene.lock), lens})
		company(this.strokes.marks, lens, scene.standing)
		Option.map(scene.player, player => this.marks.foam(player.me, lens, scene.eye.at))
		this.strokes.chalk.write(scene.at, {keys: this.device === 'keys', still: how.still})
		brushes.stroke.draw(pass, this.strokes.marks, this.glass)
		brushes.cord.draw(pass, this.strokes.cords, view)
		brushes.chalk.draw(pass, this.strokes.chalk, this.glass)
		this.strokes.chalk.count = 0
	}

	prepare(player: Option.Option<Player>) {
		return Effect.gen({self: this}, function* () {
			const start = Option.getOrUndefined(player)
			if (Predicate.isUndefined(start)) return
			const aim = this.aimOf(start)
			while (aim.ready(60, 40)) yield* Effect.yieldNow
		})
	}

	private aimOf(player: Player) {
		const aim = pipe(
			this.aim,
			Option.filter(one => one.me === player.me),
			Option.getOrElse(() => ({aim: new Aim(player.me, player.land, player.foe, this.tops), me: player.me}))
		)
		this.aim = Option.some(aim)
		return aim.aim
	}

	private ropes(scene: Scene, lens: Lens) {
		this.strokes.cords.begin(lens, scene.eye.at)
		for (const one of scene.standing) {
			pipe(
				this.cords,
				MutableHashMap.get(one.nth),
				Option.orElse(() => (one.body.act.hauls ? Option.some(new Cord()) : Option.none())),
				Option.map(rope => {
					rope.step(one.body, shiftOf(one), scene.seconds)
					this.strokes.cords.add(rope, one.colour)
					if (rope.live > 0) MutableHashMap.set(this.cords, one.nth, rope)
					else MutableHashMap.remove(this.cords, one.nth)
				})
			)
		}
	}
}
