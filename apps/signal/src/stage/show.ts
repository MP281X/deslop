// One open world: what the rules say 120 times a second, drawn once a picture.
import {Array, Effect, HashSet, MutableHashMap, Number, Option, pipe} from 'effect'

import type {HttpClient} from 'effect/http'
import {Vector3} from 'three'

import {Lens} from './camera-lens.ts'
import type {View} from './camera-shot.ts'
import {Follow} from './camera.ts'
import type {Drawing, Stage, Style} from './drawing.ts'
import {Pulse} from './pulse.ts'
import {Sight} from './sight.ts'

import {Brush} from '#brush/brush.ts'
import type {Fighter} from '#brush/fencer.ts'
import type {Sound} from '#brush/sound.ts'
import {Hands} from '#hands/hands.ts'
import type {FightView} from '#hands/signs.ts'
import {Knight} from '#hero/knight.ts'
import {Crowd} from '#people/crowd.ts'
import type {Room} from '#room/client.ts'
import type {World} from '#room/world.ts'
import {LIFE} from '#rules/body.ts'
import type {Body, FoeView} from '#rules/body.ts'
import {wayTo} from '#rules/foe.ts'
import type {Hero} from '#rules/hero.ts'
import {forRange} from '#rules/math.ts'
import {ATTACKS, DT} from '#rules/timings.ts'

// How high over the enemy's feet its life is shown.
const OVER_HEAD = 2.65
// How much of a friend in the way is left out.
const THIN = 0.8

export type Page = {
	// Tells the menu how the open world can be drawn.
	readonly offer: (styles: readonly Style[]) => Effect.Effect<unknown>
	readonly room: Room
	readonly screen: HTMLElement
	readonly sound: Sound
}

export type ShowOptions = {
	readonly drawing: Drawing
	readonly page: Page
	readonly run: (effect: Effect.Effect<void, never, HttpClient.HttpClient>) => void
	readonly stage: Stage
	readonly world: World
}

export class Show {
	readonly brushed
	readonly ready
	private readonly anchor = new Vector3()
	private readonly brush: Brush
	private readonly coming: ShowOptions
	private readonly crowd: Crowd
	private follow = Option.none<Follow>()
	private readonly hands: Hands
	private height = 0
	private last = 0
	private readonly knights = MutableHashMap.empty<number, Knight>()
	private readonly lens: Lens
	private openedAt = 0
	private readonly pulse = new Pulse()
	private request = 0
	private sight = Option.none<Sight>()
	private style = ''
	private width = 0

	constructor(coming: ShowOptions) {
		this.coming = coming
		this.lens = new Lens(coming.stage.camera)
		this.crowd = new Crowd({drawing: coming.drawing, place: coming.world.place, world: coming.world.choice})
		this.brush = new Brush({crowd: this.crowd, drawing: coming.drawing, stage: coming.stage})
		this.hands = new Hands({
			canvas: coming.stage.canvas,
			onOrder: order => {
				coming.world.hero.order(order, coming.world.foe)
			},
			onTurn: (dx, dy) => {
				Option.map(this.follow, follow => {
					follow.turn(dx, dy)
				})
			},
			situation: () => ({
				canJump:
					coming.world.foe.kind === 'doorman' &&
					(coming.world.foe.action !== 'attack' || ATTACKS[coming.world.foe.attack].sign !== 'white'),
				isAir: coming.world.hero.body.air > 0,
				isBusy: coming.world.hero.isBusy,
				isFighting: coming.world.hero.isFighting
			})
		})
		coming.stage.scene.add(this.crowd.root, this.brush.root)
		this.brushed = this.brush.ready
		this.ready = Effect.all(
			[
				this.crowd.ready,
				Effect.map(this.come(coming.world.id).ready, motion => {
					this.crowd.recording = Option.some(motion)
				})
			],
			{concurrency: 'unbounded', discard: true}
		)
	}

	// Another knight, seen as soon as they are dressed.
	private come(id: number) {
		const knight = new Knight({
			drawing: this.coming.drawing,
			mask: Number.decrement(id),
			place: this.coming.world.place
		})
		MutableHashMap.set(this.knights, id, knight)
		this.coming.stage.scene.add(knight.root)
		return knight
	}

	private knightOf(id: number, body: Body) {
		return pipe(
			this.knights,
			MutableHashMap.get(id),
			Option.getOrElse(() => {
				const knight = this.come(id)
				this.coming.run(
					pipe(
						knight.ready,
						Effect.map(() => {
							knight.prime(body)
						}),
						Effect.ignore({log: 'Warn', message: 'A friend could not be drawn'})
					)
				)
				return knight
			})
		)
	}

	private get view() {
		const hero: Hero = this.coming.world.hero
		return {
			body: hero.body,
			bystanders: this.coming.world.place.ground.bystanders,
			focus: hero.focus,
			foe: this.coming.world.view,
			isWithdrawn: hero.isWithdrawn
		} satisfies View
	}

	// Everything is there: the first picture.
	begin() {
		const world = this.coming.world
		this.fit()
		const sight = new Sight(this.coming.drawing.solids)
		const follow = new Follow({place: world.place, sight, stage: this.coming.stage})
		if (world.isUntouched && innerWidth / innerHeight < 0.96) {
			Option.map(world.place.lens.narrow, look => {
				world.hero.look(look[0], look[1])
			})
		}
		follow.reset(world.hero.body)
		this.follow = Option.some(follow)
		this.sight = Option.some(sight)
		for (const knight of Array.fromIterable(MutableHashMap.values(this.knights))) knight.prime(world.hero.body)
		this.tick()
		this.draw(0)
		document.body.classList.add('on')
		performance.mark('playable')
		// Later worlds of the same page do not count: it says how long somebody waited for the game.
		this.openedAt = performance.getEntriesByName('playable')[0]?.startTime ?? 0
		for (const still of document.querySelectorAll('.still')) still.remove()
	}

	private tick() {
		const world: World = this.coming.world
		const sound: Sound = this.coming.page.sound
		this.hands.tick(DT)
		const stick = this.hands.stick()
		Option.map(Option.all({follow: this.follow, sight: this.sight}), eyes => {
			const body = world.step(eyes.follow.steer(DT, stick.u, stick.v, this.view))
			const people = [{body, id: world.id}, ...world.friends]
			this.crowd.move(
				body.clock,
				Array.map(people, one => one.body),
				world.view
			)
			eyes.sight.panel(this.crowd.door(world.view))
			const fighters = Array.map(people, one => {
				const knight = this.knightOf(one.id, one.body)
				// Seats are handed out after the first picture, so mine is not known when a knight comes.
				knight.wear(one.id === world.id ? Option.none() : Option.some(one.id))
				const footfalls = knight.step(DT, {blade: this.crowd.blade, body: one.body, foe: world.view}, eyes.sight)
				return {body: one.body, footfalls, id: one.id, pose: knight.pose} satisfies Fighter
			})
			eyes.sight.panel(Option.none())
			for (const told of world.take()) {
				this.brush.tell(told.happening)
				sound.tell(told.happening, {isMine: told.isMine})
				if (told.isMine) eyes.follow.feel(told.happening)
			}
			this.brush.step(DT, fighters, world.view, body.clock)
			sound.step(fighters, world.id, world.view)
			this.dismiss(HashSet.fromIterable(Array.map(people, one => one.id)))
		})
	}

	private dismiss(here: HashSet.HashSet<number>) {
		MutableHashMap.forEach(this.knights, (knight, id) => {
			if (HashSet.has(here, id)) return
			knight.dispose()
			MutableHashMap.remove(this.knights, id)
		})
	}

	private fit() {
		if (this.width === innerWidth && this.height === innerHeight) return
		this.width = innerWidth
		this.height = innerHeight
		const ratio = this.coming.drawing.sharpness(this.width, this.height)
		this.coming.stage.renderer.setSize(Number.round(this.width * ratio, 0), Number.round(this.height * ratio, 0), false)
		this.lens.fit(this.width, this.height)
	}

	draw(dt: number) {
		const drawing: Drawing = this.coming.drawing
		const world: World = this.coming.world
		const hero: Hero = world.hero
		const body: Body = hero.body
		this.fit()
		const style = Option.getOrElse(this.coming.page.room.choice.style, () => drawing.styles[0]?.id ?? '')
		if (style !== this.style) {
			this.style = style
			drawing.setStyle(style)
		}
		Option.map(this.follow, follow => {
			follow.position(dt, this.view)
		})
		this.coming.stage.camera.updateMatrixWorld()
		this.clear(dt, body)
		this.hands.draw({
			fight: hero.isFighting ? Option.some(this.fight(body)) : Option.none(),
			hp: hero.duelist.hp / LIFE
		})
		this.crowd.update(body.clock, world.view, this.coming.stage.camera)
		drawing.frame(dt, body, world.view.at, hero.focus, world.view)
		drawing.render(dt, body)
	}

	// Friends never hide my own knight, nor the enemy in a fight.
	private clear(dt: number, body: Body) {
		const foe: FoeView = this.coming.world.view
		const seen = [{x: body.x, z: body.z}, ...(body.isFighting && foe.hp > 0 ? [{x: foe.at[0], z: foe.at[2]}] : [])]
		for (const friend of this.coming.world.friends) {
			const share = Array.reduce(seen, 0, (most, one) => Number.max(most, this.hides(friend.body, one)))
			pipe(
				this.knights,
				MutableHashMap.get(friend.id),
				Option.map(knight => {
					knight.clear(dt, share)
				})
			)
		}
	}

	// How much of somebody has to go for the eyes to reach what is behind them: all of whoever stands right before the eyes.
	private hides(one: Body, behind: {readonly x: number; readonly z: number}) {
		const eyes: Vector3 = this.coming.stage.camera.position
		const way = wayTo({x: eyes.x, z: eyes.z}, behind)
		const x = one.x - eyes.x
		const z = one.z - eyes.z
		const ahead = x * way.x + z * way.z
		const aside = Math.abs(x * way.z - z * way.x)
		if (!Number.between(ahead, {maximum: way.far - 0.4, minimum: -0.6}) || aside > 0.75 + 0.2 * (way.far - ahead)) {
			return 0
		}
		return Math.hypot(x, z) < 1.7 ? 1 : THIN
	}

	private fight(body: Body) {
		const view: FoeView = this.coming.world.view
		const way = wayTo({x: view.at[0], z: view.at[2]}, body)
		return {
			away: this.pointOf(body.x + 1.3 * way.x, body.y, body.z + 1.3 * way.z),
			foe: this.pointOf(view.at[0], view.at[1] + (view.kind === 'doorman' ? 4.26 : OVER_HEAD), view.at[2]),
			free: this.coming.world.hero.free,
			hp: view.hp / view.most,
			me: this.pointOf(body.x, body.y, body.z),
			parries: body.parries,
			sign: view.sign
		} satisfies FightView
	}

	// Where on the screen something is; nothing behind the camera.
	private pointOf(x: number, y: number, z: number) {
		const at = this.anchor.set(x, y, z).project(this.coming.stage.camera)
		return Math.abs(at.z) > 1
			? Option.none()
			: Option.some([(1 + at.x) * this.width * 0.5, (1 - at.y) * this.height * 0.5] as const)
	}

	// Until another world is picked.
	get play() {
		return Effect.callback<never>(() => {
			const room: Room = this.coming.page.room
			const frame = (now: number) => {
				this.request = requestAnimationFrame(frame)
				const began = performance.now()
				const passed = now - this.last
				this.last = now
				const steps = room.step(passed / 1000)
				forRange(0, steps, () => {
					this.tick()
				})
				room.say()
				this.draw(passed / 1000)
				Option.map(
					this.pulse.beat(passed, performance.now() - began, {
						opened: this.openedAt,
						people: Number.increment(this.coming.world.friends.length)
					}),
					feeling => {
						room.feel(feeling)
					}
				)
			}
			this.last = performance.now()
			this.request = requestAnimationFrame(frame)
			return Effect.sync(() => {
				cancelAnimationFrame(this.request)
			})
		})
	}
	dispose() {
		this.hands.dispose()
		MutableHashMap.forEach(this.knights, knight => {
			knight.dispose()
		})
		this.brush.dispose()
		this.crowd.dispose()
	}
}
