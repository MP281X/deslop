// One game as one phone plays it: your rider, the others as far as this phone knows, slow motion, and the pieces of what broke.
import {Array, Function, MutableHashSet, Number, Option, pipe} from 'effect'

import {rushed} from './effects.ts'
import type {Figure} from './figure.ts'
import {Friends} from './friends.ts'
import {Game} from './game.ts'

import type {Giant} from '#giants/giant.ts'
import {Pieces} from '#giants/pieces.ts'
import type {Figures} from '#rig/figures.ts'
import {clamp, smooth} from '#rig/space.ts'
import type {Vector} from '#rig/space.ts'
import {News, TODAY} from '#room/contract.ts'
import type {Place, Word} from '#room/contract.ts'

// How many poses a second bodies take.
export const TICKS = 12

// What the other phones have to know.
export type Outbox = {readonly say: (word: Word) => void; readonly shatter: (giant: number) => void}

export class World extends Game {
	mine: Figure
	pieces: readonly Pieces[] = []
	// The giants one sees, the nearest first.
	sight: readonly Giant[] = []
	// Time runs slower, and stops for a moment, when a heart breaks.
	slow = 1
	stop = 0
	// Nobody touches the screen: the computer shows how it goes.
	isDemo = true

	// While nobody plays it swings so many metres to a side, to show that one can.
	swing = 0

	private isDown = false
	// The glass to the left and right of where the thumb came down, how far it slid, and how much of that another drive already had.
	private glass: readonly [left: number, right: number] = [190, 190]
	private slid = 0
	private had = 0
	private idle = 0
	private places: readonly Place[] = [0]
	private owner: Place = 0
	private readonly clay: Figures
	private readonly friends: Friends
	private readonly outbox: Outbox

	constructor(clay: Figures, outbox: Outbox, seed: number) {
		super(TODAY, seed)
		this.clay = clay
		this.outbox = outbox
		this.friends = new Friends(this)
		this.mine = this.figures[0]
		this.mine.rider.s = -2
		this.mine.rider.y += 7
		this.mine.rider.air = true
	}

	override tell(from: Figure, word: Word) {
		if (this.isMoved(from) && !this.isMoved(this.figure(word.to))) this.outbox.say(word)
	}

	private isPerson(place: Place) {
		return Array.contains(this.places, place)
	}

	people() {
		return this.places.length
	}

	// The riders this phone moves: yours, and for the oldest phone the computer's.
	private isMoved(figure: Figure) {
		return figure === this.mine || (this.owner === this.mine.place && !this.isPerson(figure.place))
	}

	moved() {
		return Array.filter(this.figures, figure => this.isMoved(figure))
	}

	// What the server says.
	hear(news: News) {
		News.match(news, {
			Broke: broke => {
				this.shatter(this.giants.get(broke.giant), this.figure(broke.place))
			},
			// Room settles the choice with what was touched on this phone.
			Chosen: Function.constVoid,
			Crew: crew => {
				this.places = crew.places
				this.owner = crew.owner
				for (const figure of this.figures) figure.heard.is &&= this.isPerson(figure.place)
			},
			Moved: moved => {
				for (const mark of moved.marks) if (mark.place !== this.mine.place) this.figure(mark.place).hear(mark)
			},
			Said: said => {
				// Everybody hears every word; it counts where that rider is moved.
				const to = this.figure(said.word.to)
				if (!this.isMoved(to)) return
				for (const played of this.rules) {
					if (played.id === said.word.rule) played.rule.hear(to, said.from, said.word.values)
				}
			},
			Welcome: welcome => {
				this.join(welcome)
			}
		})
	}

	private join(welcome: typeof News.cases.Welcome.Type) {
		// The game's clock may be another one: what was meant for a moment from now still is.
		for (const figure of this.figures) figure.retime(welcome.seconds - this.time)
		for (const giant of this.sight) giant.hit += welcome.seconds - this.time
		this.time = welcome.seconds
		this.begin()
		MutableHashSet.clear(this.giants.broke)
		for (const n of welcome.broke) MutableHashSet.add(this.giants.broke, n)
		// Places change hands, but nobody's ride jumps.
		const seat = this.figure(welcome.place)
		if (seat !== this.mine) {
			this.pilot.ghost.copy(seat.rider)
			seat.rider.copy(this.mine.rider)
			seat.rode = this.mine.rode
			this.mine.rider.copy(this.pilot.ghost)
			this.mine.rode = 0
			this.mine = seat
		}
		Option.map(welcome.near, near => {
			this.drop(near.s + 6, near.x + 3)
		})
	}

	// Alone again until the next welcome.
	part() {
		this.places = [this.mine.place]
		this.owner = this.mine.place
		for (const figure of this.figures) figure.heard.is = false
	}

	// You come down here, out of the sky.
	private drop(s: number, x: number) {
		this.mine.rider.start(s, x, this.land.height(x, s))
		this.mine.forget()
	}

	// The thumb is here, with so many pixels of glass to its left and right: from now on it is you who rides.
	press(left = 190, right = 190) {
		this.isDemo = false
		this.idle = 0
		this.isDown = true
		this.glass = [left, right]
		this.slid = 0
		this.had = 0
		this.mine.drive.press(left, right)
		this.mine.wake()
	}

	// How far it slid from where it came down, right and down, and when, in seconds.
	slide(right: number, down: number, at: number) {
		this.slid = right
		if (this.isDown && !this.isDemo && this.mine.drive.isThumb) this.mine.drive.slide(right - this.had, down, at)
	}

	lift(at = 0) {
		if (this.isDown && !this.isDemo) this.mine.drive.lift(at)
		this.isDown = false
	}

	protected override lands(figure: Figure) {
		if (Math.abs(figure.rider.s - this.mine.rider.s) > 60) return
		super.lands(figure)
		if (figure === this.mine && figure.rider.landed > 18) this.jolt(clamp(figure.rider.landed / 130, 0, 0.35))
	}

	protected override shatter(giant: Giant, by: Figure) {
		if (!super.shatter(giant, by)) return false
		this.pieces = Option.match(this.clay.shape(giant.body.figure, giant.body.pieces), {
			onNone: () => [],
			onSome: shape => [new Pieces(giant, shape.centres, by.rider)]
		})
		if (by === this.mine) this.outbox.shatter(giant.n)
		if (Math.abs(this.mine.rider.s - giant.s) >= 260) return true
		this.jolt(1)
		for (const figure of this.figures) figure.celebrate(this.time + 0.35, figure === by ? 0.3 : 0)
		if (by === this.mine) {
			this.stop = 0.1
			this.slow = by.rider.speed() > 66 ? 0.1 : 0.17
		} else {
			this.mine.rider.nudge(6, 0, 0)
		}
		return true
	}

	private steer(dt: number) {
		const away = this.mine.home - this.mine.rider.x
		this.idle = this.isDown && !this.isDemo ? 0 : this.idle + dt
		this.mine.rode = this.isDemo ? 0 : this.mine.rode + dt
		if (this.isDemo) {
			const giant = this.giants.next(this.mine.rider.s + 6)
			const isOpen = this.mine.drive.isFree && giant.s - this.mine.rider.s > 170
			this.swing = isOpen ? Math.sin(this.time * 1.6) * 11 : 0
			this.mine.drive.steer({
				aim: clamp((away + this.swing) / 9, -1, 1),
				hold: this.pilot.holds(this.mine.rider, giant)
			})
		} else if (!this.isDown) {
			this.mine.drive.rest(away)
			this.isDemo = this.idle > 14
		} else if (!this.mine.drive.isThumb) {
			// Another way to steer, or another place, under a thumb that never left.
			this.had = this.slid
			this.mine.drive.press(this.glass[0] + this.slid, this.glass[1] - this.slid)
		}
	}

	// Nobody is left behind: the wind takes you along to the others.
	private gather(dt: number) {
		const ahead = Array.reduce(this.others(this.mine), 0, (most, friend) =>
			friend.heard.is && this.isPerson(friend.place) ? Number.max(most, friend.rider.s - this.mine.rider.s) : most
		)
		if (ahead > 420) {
			this.drop(this.mine.rider.s + ahead - 12, 4)
		} else if (ahead > 45) {
			const wind = Number.min(34, (ahead - 45) * 0.2) * dt
			this.mine.rider.along += wind
			if (this.mine.rider.air) this.mine.rider.vs += wind
		}
	}

	// `wall` are seconds of the clock on the wall.
	step(wall: number) {
		if (this.stop > 0) {
			this.stop -= wall
			return
		}
		const dt = wall * this.slow
		const steps = Number.max(1, Math.ceil(dt * 120))
		this.time += dt
		this.steer(dt)
		this.stir(this.mine, dt)
		for (const _ of Array.range(1, steps)) {
			this.ride(this.mine, dt / steps)
			this.meet(this.mine, dt / steps)
		}
		for (const played of this.rules) played.rule.step(this.mine, dt)
		this.gather(dt)
		this.friends.step(
			dt,
			this.mine,
			Array.filter(this.moved(), figure => figure !== this.mine)
		)
		for (const friend of this.others(this.mine)) {
			if (friend.heard.is) {
				friend.expect(dt)
				if (friend.heard.age < 1.2) this.ride(friend, dt)
				friend.approach(dt)
			}
		}
		this.settle(dt)
	}

	// Bodies for the next picture, seen from `eye` (x, y and -s from `origin`).
	show(eye: Vector, origin: number, dt: number) {
		const tick = Math.floor(this.time * TICKS)
		for (const figure of this.figures) {
			const away = Math.hypot(figure.rider.x - eye[0], figure.rider.y + 1.5 - eye[1], origin - figure.rider.s - eye[2])
			figure.near = figure === this.mine ? 1 : smooth(3, 7, away)
			figure.show(tick, this.time)
			figure.stand(dt)
		}
		const first = this.giants.next(this.mine.rider.s - 40).n
		this.sight = pipe(
			Array.range(first, first + 3),
			Array.map(n => this.giants.get(n)),
			Array.filter(giant => giant.s < this.mine.rider.s + 560 && !this.giants.isBroken(giant))
		)
		for (const giant of this.sight) giant.show(tick, this.mine.rider, this.time)
	}

	private settle(dt: number) {
		for (const figure of this.figures) {
			figure.smash -= dt
			if (figure.cheer > 0 && this.time > figure.cheerAt) figure.cheer -= dt
			figure.rider.heat = clamp(figure.rider.heat + (figure.rider.sure ? dt * 9 : -dt * 4), 0, 1)
		}
		rushed(this, this.mine.rider, dt)
		this.strokes.step(dt)
		for (const pieces of this.pieces) pieces.step(dt, this.land)
		this.pieces = Array.filter(this.pieces, pieces => pieces.age <= 9)
		this.shake *= Math.exp(-dt * 6)
		this.slow += (1 - this.slow) * (1 - Math.exp(-dt * (this.slow < 0.5 ? 9 : 5)))
	}
}
