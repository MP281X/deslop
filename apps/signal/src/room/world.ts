// The game on this machine: my own knight, played at once, the others a moment behind, and one enemy the server has the last word about.
import {Array, Number, Option, Tuple, pipe} from 'effect'

import {News} from './contract.ts'
import type {Game, Welcome, Mark} from './contract.ts'
import {Friend} from './friend.ts'
import {markOf, traceOf} from './mark.ts'
import {Battles, waiting} from './shared.ts'

import type {Body, FoeView, Happening, Passage} from '#rules/body.ts'
import {happeningOf} from '#rules/deeds.ts'
import {viewOf} from '#rules/foe.ts'
import type {Deed, Foe} from '#rules/foe.ts'
import {Hero} from '#rules/hero.ts'
import {wrap} from '#rules/math.ts'
import {startOf} from '#rules/place.ts'
import type {Place} from '#rules/place.ts'
import {DT, HZ, ticksIn} from '#rules/timings.ts'
import type {Steer} from '#rules/walker.ts'

const NOWHERE = {x: 0, yaw: 0, z: 0}
// The server settles a second ago, and its word is on its way for a while.
const BACK = ticksIn(1.75)
// Longer than this nobody was here to see.
const LONG = 10 * HZ
// A deed the server has not counted by then never will be.
const LATEST = 3 * HZ

type Told = {readonly happening: Happening; readonly isMine: boolean}

export class World {
	readonly choice: number
	friends: readonly Friend[] = []
	readonly hero: Hero
	readonly place: Place
	view: FoeView

	// Mine that the server has not counted yet.
	deeds: readonly Deed[] = []
	private last = Option.none<Mark>()
	// How far the drawn enemy still is from where the server put it.
	private off = NOWHERE
	private passage = Option.none<Passage>()
	private timeline: Battles

	private told: readonly Told[] = []

	constructor(world: number, settled: Game['settled'], id: number) {
		this.choice = world
		this.timeline = new Battles(world, settled, BACK)
		this.place = this.timeline.place
		this.hero = new Hero(this.place, id)
		this.view = viewOf(this.foe)
	}

	static fresh(world: number, options: {readonly id: number; readonly tick: number}) {
		return new World(world, waiting(world, options.tick), options.id)
	}

	get tick() {
		return this.timeline.tick
	}

	get settled() {
		return this.timeline.settled
	}

	get id() {
		return this.hero.duelist.id
	}

	// The game as the server knows it. My knight stays as they are.
	follow(welcome: Welcome, tick: number) {
		this.hero.duelist.id = welcome.seat
		this.hero.duelist.countOn(welcome.counted)
		this.friends = Array.filter(this.friends, friend => friend.id !== welcome.seat)
		this.correct(() => {
			this.timeline = new Battles(this.choice, welcome.game.settled, BACK)
			this.deeds = pipe(
				this.deeds,
				Array.filter(deed => deed.n > welcome.counted && deed.tick > welcome.game.settled.tick),
				Array.map(deed => ({...deed, by: welcome.seat}))
			)
			// First where everybody was, up to now: a deed is filed at its own step only once that step is there.
			for (const one of welcome.news) if (News.isAnyOf(['Moved'])(one)) this.file(one, {isPast: true})
			this.timeline.advance(Number.max(tick, welcome.game.settled.tick))
			for (const one of welcome.news) if (News.isAnyOf(['Done'])(one)) this.file(one, {isPast: true})
			for (const deed of this.deeds) this.timeline.hear(deed)
			this.timeline.advance(this.tick)
		})
	}

	hear(news: readonly News[], counted: number, settled: Game['settled']) {
		this.deeds = Array.filter(this.deeds, deed => deed.n > counted)
		const tick = this.tick
		this.correct(() => {
			for (const one of news) this.file(one, {isPast: false})
			this.timeline.settle(settled)
			this.timeline.advance(tick)
		})
	}

	private file(news: News, options: {readonly isPast: boolean}) {
		News.match(news, {
			Done: done => {
				this.timeline.hear(done.deed)
				if (options.isPast) return
				if (done.deed.by !== this.id) this.hero.duelist.protectedBy(done.deed)
				pipe(
					this.friends,
					Array.findFirst(friend => friend.id === done.deed.by),
					Option.map(friend => {
						friend.do(done.deed)
					})
				)
			},
			Moved: moved => {
				this.timeline.trace(traceOf(moved.seat, moved.mark))
				if (moved.seat === this.id) return
				pipe(
					this.friends,
					Array.findFirst(friend => friend.id === moved.seat),
					Option.match({
						onNone: () => {
							this.friends = [...this.friends, new Friend(moved.seat, moved.mark, this.place.ground)]
						},
						onSome: friend => {
							friend.hear(moved.mark, this.tick)
						}
					})
				)
			}
		})
	}

	// Whatever the past turns out to have been, the enemy glides there instead of jumping; one that came back starts anew.
	private correct(change: () => void) {
		const before: Foe = this.foe
		change()
		const after: Foe = this.foe
		const x = this.off.x + before.x - after.x
		const z = this.off.z + before.z - after.z
		this.off =
			Math.hypot(x, z) > 4 || (before.action === 'fallen' && after.action !== 'fallen')
				? NOWHERE
				: {x, yaw: wrap(this.off.yaw + before.yaw - after.yaw), z}
	}

	// Lets pass what nobody saw.
	skip(tick: number) {
		if (tick - this.tick > LONG) {
			this.timeline = new Battles(
				this.choice,
				{foe: this.timeline.court.foe, gate: Option.map(this.timeline.gate, line => line.foe), tick},
				BACK
			)
			return
		}
		this.timeline.advance(tick)
	}

	step(steer: Steer) {
		const tick = Number.increment(this.tick)
		this.timeline.advance(tick)
		this.hero.step(steer, this.here)
		const body: Body = this.hero.body
		if (Option.isSome(body.passage)) this.passage = body.passage
		this.friends = Array.filter(this.friends, friend => !friend.isGone(tick))
		this.told = [
			...this.told,
			...Array.flatMap(this.friends, friend =>
				Array.map(friend.step(tick, this.timeline), happening => ({happening, isMine: false}))
			)
		]
		this.collect()
		const fade = Math.exp(-9 * DT)
		this.off = {x: this.off.x * fade, yaw: this.off.yaw * fade, z: this.off.z * fade}
		const view = viewOf(this.foe)
		if (view.kind !== this.view.kind) this.off = NOWHERE
		this.view = {
			...view,
			at: [view.at[0] + this.off.x, view.at[1], view.at[2] + this.off.z],
			yaw: view.yaw + this.off.yaw
		}
		return body
	}

	collect() {
		const tick = this.tick
		const mine = this.hero.take()
		this.deeds = [...Array.filter(this.deeds, deed => deed.tick > tick - LATEST), ...mine.deeds]
		const felt = Array.getSomes(
			Array.map(mine.deeds, deed =>
				happeningOf(deed, this.foe, this.timeline.fightAt(deed.z).outcome(deed), this.hero.body.y)
			)
		)
		this.told = [...this.told, ...Array.map([...mine.happenings, ...felt], happening => ({happening, isMine: true}))]
	}

	get collector() {
		return this.timeline.court.foe
	}
	get gateFloor() {
		return Option.match(this.timeline.gate, {onNone: Array.empty<number>, onSome: gate => gate.foe.floor})
	}
	get here() {
		return this.timeline.fightAt(this.hero.isFighting ? this.hero.duelist.z : this.hero.walker.z)
	}
	get foe() {
		return this.here.foe
	}

	// What happened since it was last asked.
	take() {
		const told = this.told
		this.told = []
		return told
	}

	// Whether something began that the others should see at once.
	get isUrgent() {
		const body: Body = this.hero.body
		return (
			Option.isSome(this.passage) ||
			Option.exists(
				this.last,
				last =>
					last.act.kind !== body.act.kind ||
					last.act.swing !== body.act.swing ||
					(last.act.phase === 'whiff') !== (body.act.phase === 'whiff') ||
					last.isFighting !== body.isFighting
			)
		)
	}

	// Me at this step, for the others; the enemy here goes by the same, so it does the same everywhere.
	mark() {
		const mark = markOf(this.hero.body, this.tick, this.passage)
		this.passage = Option.none()
		this.last = Option.some(mark)
		this.timeline.trace(traceOf(this.id, mark))
		return mark
	}

	private get entrance() {
		return startOf(this.place, this.id)
	}
	// Still where they came in.
	get isUntouched() {
		const [x, , z] = this.entrance
		return Math.hypot(this.hero.walker.x - x, this.hero.walker.z - z) < 0.6
	}

	private beside(friend: Body) {
		for (const i of Array.range(this.id, this.id + 7)) {
			const angle = (i * Math.PI) / 4
			const free = this.place.ground.free({
				isAirborne: false,
				isBeyond: false,
				radius: 0.451,
				x: friend.x + Math.sin(angle) * 1.5,
				y: friend.y,
				z: friend.z + Math.cos(angle) * 1.5
			})
			const y = this.place.ground.under(free.x, friend.y + 0.58, free.z).level
			if (
				Math.abs(y - friend.y) < 0.58 &&
				Array.every(this.friends, f => Math.hypot(f.body.x - free.x, f.body.z - free.z) > 1)
			) {
				this.hero.warp(Tuple.make(free.x, y, free.z, friend.aim, friend.tilt))
				return true
			}
		}
		return false
	}
	// Steps in as one of so many.
	arrive() {
		const lead = {along: 0, body: Option.none<Body>()}
		for (const one of this.friends) {
			const near = this.place.line.closest(one.body.x, one.body.z)
			if (near.along >= lead.along) {
				lead.along = near.along
				lead.body =
					near.far > 3 || Math.abs(this.place.line.place(near.along)[1] - one.body.y) > 1
						? Option.some(one.body)
						: Option.none()
			}
		}
		for (const friend of Option.toArray(lead.body)) {
			if (this.beside(friend)) return
		}
		this.hero.warp(lead.along > 20 ? startOf(this.place, this.id, lead.along - 2) : this.entrance)
	}
}
