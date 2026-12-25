// One game as one phone plays it: your rider, the others as far as this phone knows, slow motion, and the pieces of what broke.
import {Array, Equal, Number, Option, Struct, pipe} from 'effect'

import {passed, rushed, sparked} from './effects.ts'
import {START} from './figure.ts'
import type {Figure} from './figure.ts'
import {Friends} from './friends.ts'
import {Game} from './game.ts'
import type {Burst} from './game.ts'
import {quicker} from './rider.ts'
import type {Feat} from './rider.ts'

import {PARTS} from '#giants/crowd.ts'
import type {Giant} from '#giants/giant.ts'
import {Pieces} from '#giants/pieces.ts'
import type {Figures} from '#rig/figures.ts'
import {clamp, length, smooth} from '#rig/space.ts'
import type {Vector} from '#rig/space.ts'
import {AHEAD, Deed, GameState, News, PLACES, TODAY, Won, changed} from '#room/contract.ts'
import type {Change, Join, Mark, Place, Run, Welcome, Word} from '#room/contract.ts'
import type {Drive} from '#steering/drive.ts'

// Metres before a giant in which somebody finds out what a thumb does, at least.
const LEARNS = 200
// How far past the first of the others one comes down who joins them, at least.
const FURTHER = 50
// Metres to their first giant if nobody is in the way, as from the start of the game.
const RUN = 380
// So much further at most, or the others would be set down where you are.
const CLOSE = 340
// How many poses a second bodies take.
export const TICKS = 12

export type Missed = {readonly at: Vector; readonly n: number; since: number}

// What everybody has to know.
export type Outbox = (deed: Deed) => void

export class World extends Game {
	mine: Figure
	pieces: readonly Pieces[] = []
	// The giants one sees, the nearest first.
	sight: readonly Giant[] = []
	// Time runs slower, and stops for a moment, when a heart breaks.
	slow = 1
	stop = 0
	// The heart you are about to miss, or did, and since when.
	missed: Missed = {at: [0, 0, 0], n: -1, since: 9}
	// Nobody touches the screen: the computer staged how it goes.
	isDemo = true

	// While nobody plays it swings so many metres to a side, to show that one can. And for how many seconds it has shown.
	swing = 0
	private shown = 0
	// Until the thumb comes down here for the first time.
	private isNew = true
	// What the computer broke here until then, to show how it goes. Nobody else hears of it.
	private staged: readonly number[] = []
	// Seconds somebody rode here, however often they put the phone down.
	rides = 0

	private isDown = false
	// The drive that has the thumb, the glass to the left and right of where it came down, how far it slid, and how much of that another drive already had.
	private held = Option.none<Drive>()
	private glass: readonly [left: number, right: number] = [190, 190]
	private slid = 0
	private had = 0
	private think = 0
	private readonly clay: Figures
	private readonly friends: Friends
	private readonly outbox: Outbox

	constructor(clay: Figures, outbox: Outbox, seed: {readonly dice: number; readonly run: typeof Run.Type}) {
		super(seed.run, TODAY, seed.dice)
		this.clay = clay
		this.outbox = outbox
		this.friends = new Friends(this)
		this.mine = this.figures[0]
		this.mine.rider.s = START
		this.mine.rider.y += 7
		this.mine.rider.air = true
	}

	override readonly tell = (from: Figure, word: Word) => {
		if (from === this.mine) this.outbox(Deed.cases.Said.make({word}))
	}

	override readonly isNear = (figure: Figure) => Math.abs(figure.rider.s - this.mine.rider.s) <= 60

	// Whom this phone rides as the computer: everybody it hears nothing of. Without a server these are all three.
	private lost() {
		return Array.filter(this.figures, figure => figure !== this.mine && figure.isLost())
	}

	isAlone() {
		return this.lost().length === Number.decrement(PLACES.length)
	}

	// The next thing that happened, for everybody in the same order. What came from here is already done.
	hear(news: News) {
		this.heard = Number.increment(this.heard)
		News.match(news, {
			Broke: broke => {
				const burst = this.giants.read(broke.giant)
				this.shatter({...burst, at: broke.at}, this.figure(broke.place))
				// Also a part of a giant that is broken here only for show.
				this.giants.take(broke.giant)
				this.staged = Array.filter(this.staged, broken => broken !== broke.giant)
				if (burst.part === 0) this.win(Won.make({at: broke.at, giant: burst.giant.n, place: broke.place}))
			},
			Changed: change => {
				this.coming = [...this.coming, change]
			},
			Said: said => {
				if (said.place !== this.mine.place) this.obey(said.word, said.place)
			}
		})
	}

	// Alone the menu is followed at once.
	change(change: Change) {
		this.choose(changed(this.choice, change), this.mine.rider.s + AHEAD)
	}

	// Into the game the server has. Somebody who rode in it until now rides on where they are.
	join(welcome: Welcome, rode: {readonly isLive: boolean}) {
		const isOther = welcome.ride.run !== this.run
		const isBack = rode.isLive && !isOther
		const before = this.time
		const seat = this.figure(welcome.place)
		this.mend()
		this.load(welcome.ride)
		// The game's clock may be another one: what was meant for a moment from now still is.
		for (const figure of this.figures) figure.retime(this.time - before)
		for (const giant of this.sight) giant.retime(this.time - before)
		if (seat !== this.mine) {
			if (isBack) {
				seat.rider.copy(this.mine.rider)
				seat.forget()
				seat.drive.isThumb = this.mine.drive.isThumb
			}
			seat.idle = this.mine.idle
			// Whoever sits there now has a thumb of their own.
			this.mine.drive.lift(0)
			this.mine.lose()
			this.mine = seat
		}
		this.move(
			Array.filter(welcome.marks, (_, place) => place !== welcome.place),
			welcome.people,
			0
		)
		if (!isBack) {
			pipe(
				welcome.marks,
				Array.get(welcome.place),
				Option.map(mark => {
					this.start(mark)
				})
			)
		}
		for (const said of welcome.missed) this.obey(said.word, said.place)
		// In a game that is new to you your first seconds are still to come, also if the thumb was quicker than the line.
		this.isNew ||= isOther
		if (isOther && !this.isDemo) this.debut()
	}

	// Goes on with the ride this page kept.
	restore(kept: Join) {
		this.isNew = kept.mark.rode === 0
		this.load(kept.ride)
		this.mine = this.figure(kept.place)
		this.sit([kept.place])
		this.start(kept.mark)
		this.rides = kept.mark.rode
	}

	// This phone's rider is there now, under whatever the thumb does.
	private start(mark: Mark) {
		const idle = this.mine.idle
		this.mine.take(mark)
		this.mine.idle = idle
		this.mine.forget()
		if (this.isDown) this.grab()
		else this.mine.drive.lift(0)
	}

	// Where the server had the others so many seconds ago, in the order of their places.
	move(marks: readonly Mark[], people: readonly Place[], ago: number) {
		if (!Equal.equals(people, this.people)) this.sit(people)
		Array.forEach(this.others(this.mine), (friend, n) => {
			pipe(
				marks,
				Array.get(n),
				Option.map(mark => {
					this.place(friend, mark, ago)
				})
			)
		})
	}

	private place(friend: Figure, mark: Mark, ago: number) {
		const isNew = friend.isLost()
		const drawn = friend.rider.spot()
		const wasNew = friend.isNew()
		if (isNew) friend.forget()
		friend.take(mark)
		if (wasNew && mark.rode > 0 && !friend.isNew() && this.isNear(friend)) sparked(this, friend, 18)
		this.catchUp(friend, ago)
		friend.settle(isNew ? friend.rider.spot() : drawn)
	}

	// You come down here, out of the sky.
	private drop(s: number, x: number) {
		this.mine.rider.stand(Option.none())
		this.mine.rider.start(s, x, this.land.height(x, s))
		this.mine.forget()
	}

	// Everybody's first seconds are the same: out of the sky, with room to try the thumb before a giant that is whole. Alone that is the very first one, with friends one ahead of them all.
	private debut() {
		this.isNew = false
		this.mend()
		const friends = Array.filter(this.others(this.mine), friend => this.isPerson(friend.place) && !friend.isLost())
		const isAlone = Array.isReadonlyArrayEmpty(friends)
		const start = this.sections[0].from > 0 ? this.mine.rider.s : START
		const from = isAlone
			? start
			: Array.reduce(friends, -Infinity, (most, friend) => Number.max(most, friend.rider.s)) + FURTHER
		const giant = this.giants.whole(this.giants.next(from + LEARNS))
		this.drop(clamp(giant.s - RUN, from, isAlone ? Infinity : from + CLOSE), 0)
	}

	// As if the computer had shown nothing.
	private mend() {
		this.giants.mend(this.staged)
		this.won = this.told()
		this.staged = []
	}

	// The hearts everybody knows of.
	private told() {
		return Array.filter(this.won, won => !Array.contains(this.staged, won.giant * PARTS))
	}

	override save() {
		const ride = super.save()
		return GameState.make(
			Struct.assign(ride, {
				broke: Array.filter(ride.broke, broken => !Array.contains(this.staged, broken)),
				won: this.told()
			})
		)
	}

	// The thumb is here, with so many pixels of glass to its left and right: from now on it is you who rides.
	press(left = 190, right = 190) {
		if (this.isNew) this.debut()
		this.isDemo = false
		this.swing = 0
		this.shown = 0
		this.mine.idle = 0
		this.isDown = true
		this.glass = [left, right]
		this.slid = 0
		this.grab()
		this.mine.wake()
	}

	// The thumb comes down where it is, or never left while the drive under it changed: another way to steer, another place, a new game.
	private grab() {
		this.had = this.slid
		this.held = Option.some(this.mine.drive)
		this.mine.drive.press(this.glass[0] + this.slid, this.glass[1] - this.slid)
	}

	// How far it slid from where it came down, right and down, and when, in seconds.
	slide(right: number, down: number, at: number) {
		this.slid = right
		if (this.isDown && !this.isDemo && Option.contains(this.held, this.mine.drive)) {
			this.mine.drive.slide(right - this.had, down, at)
		}
	}

	lift(at = 0) {
		if (this.isDown && !this.isDemo) this.mine.drive.lift(at)
		this.isDown = false
	}

	protected override lands(figure: Figure) {
		if (!this.isNear(figure)) return
		super.lands(figure)
		if (figure === this.mine && figure.rider.landed > 18) this.jolt(clamp(figure.rider.landed / 130, 0, 0.35))
	}

	protected override does(figure: Figure, feat: Feat) {
		if (Math.abs(figure.rider.s - this.mine.rider.s) > 60) return
		super.does(figure, feat)
		if (figure === this.mine && feat === 'cap') this.jolt(0.22)
	}

	// Its pieces leave the body as it is now.
	private scatter(burst: Burst, by: Figure) {
		const others = Array.filter(this.pieces, old => old.giant !== burst.giant)
		this.pieces = pipe(
			this.pieces,
			Array.findFirst(old => old.giant === burst.giant),
			Option.orElse(() =>
				Option.map(
					this.clay.shape(burst.giant.body.figure, burst.giant.body.pieces),
					shape => new Pieces(burst.giant, shape)
				)
			),
			Option.match({
				onNone: () => others,
				onSome: pieces => {
					pieces.free(by.rider, burst.part)
					return [...Array.takeRight(others, 1), pieces]
				}
			})
		)
	}

	private report(broken: number, by: Figure) {
		if (this.isNew) {
			this.staged = Array.append(this.staged, broken)
			// Friends have a crown and a rainbow of their own.
			if (!this.isAlone()) this.won = this.told()
		} else if (by === this.mine) {
			this.outbox(Deed.cases.Broke.make({giant: broken}))
		}
	}

	protected override shatter(burst: Burst, by: Figure) {
		if (!this.giants.isBroken(burst.giant, burst.part)) this.scatter(burst, by)
		if (!super.shatter(burst, by)) return false
		this.report(burst.giant.n * PARTS + burst.part, by)
		if (Math.abs(this.mine.rider.s - burst.giant.s) >= 260) return true
		if (burst.part > 0) {
			this.crack(burst.giant, by)
			return true
		}
		this.jolt(1)
		for (const figure of this.figures) figure.celebrate(this.time + 0.35, figure === by ? 0.3 : 0)
		// Whoever threw feels it as whoever flew.
		if (by === this.mine || by.isThrownBy(this.mine.place, burst.giant.n)) {
			this.stop = 0.1
			this.slow = by.rider.speed() > 66 ? 0.1 : 0.17
		} else {
			this.mine.rider.nudge(6, 0, 0)
		}
		return true
	}

	// A part of a giant is gone: a small stop, if it was a large part.
	private crack(giant: Giant, by: Figure) {
		this.jolt(giant.isHard ? 0.55 : 0.12)
		if (by !== this.mine || !giant.isHard) return
		this.stop = 0.05
		this.slow = 0.4
		this.mine.smash = 0.25
	}

	// The giant answers you: for a moment time goes slower, so you see it.
	protected override baffle(giant: Giant, by: Figure) {
		if (Math.abs(by.rider.s - this.mine.rider.s) > 120) return
		super.baffle(giant, by)
		if (by === this.mine && giant.isTrial) this.slow = 0.5
	}

	// Just before you fly past a heart time goes slower and a ring opens around it: you see why, and may still get there.
	private warn(giant: Giant) {
		if (this.isDemo || this.missed.n === giant.n || !giant.misses(this.mine.rider)) return
		this.missed = {at: [giant.x + giant.aside, giant.y + giant.heart, giant.s - giant.front], n: giant.n, since: 0}
		this.slow = 0.18
		passed(this, giant)
	}

	private steer(dt: number) {
		const rider = this.mine.rider
		const giant = this.giants.next(rider.s + 6)
		const home = giant.x + this.mine.home
		if (!this.giants.isBroken(giant)) this.warn(giant)
		if (this.isDemo) {
			this.mine.rode = 0
			this.demo(giant, home, dt)
			return
		}
		this.mine.idle = this.isDown ? 0 : this.mine.idle + dt
		this.rides += dt
		this.mine.rode = this.rides
		if (!this.isDown) {
			this.mine.drive.rest(this.land.homes(rider.s) ? giant.drift(rider, home) - rider.x : 0)
			this.isDemo = this.mine.idle > 14
		} else if (!Option.contains(this.held, this.mine.drive)) {
			this.grab()
		}
	}

	private demo(giant: Giant, home: number, dt: number) {
		const rider = this.mine.rider
		const line = this.land.line(rider.x, rider.s)
		// The first thing it shows, and then wherever nothing is to be met.
		const isOpen = this.mine.drive.isFree && Option.isNone(line) && (this.shown < 0.6 || giant.s - rider.s > 170)
		this.swing += ((isOpen ? Math.sin(this.shown * 1.6) * 11 : 0) - this.swing) * clamp(dt * 6, 0, 1)
		this.shown += dt
		const aim = Option.match(line, {
			onNone: () => (giant.target(rider, home) - rider.x + this.swing) / 9,
			onSome: x => (x - rider.x) / 6
		})
		this.mine.drive.steer({aim: clamp(aim, -1, 1), hold: this.holds(this.mine)})
	}

	// Nobody is left behind: the wind takes you along to the others, but not to somebody who just came down ahead of everybody.
	private gather(dt: number) {
		// Not off the way back from a giant that waits for a second try.
		if (this.mine.rider.vs < 0 && this.giants.next(this.mine.rider.s).still > this.time) return
		const ahead = Array.reduce(this.others(this.mine), 0, (most, friend) =>
			this.isPerson(friend.place) && !friend.isLost() && !friend.isNew()
				? Number.max(most, friend.rider.s - this.mine.rider.s)
				: most
		)
		if (ahead > 420) {
			this.drop(this.mine.rider.s + ahead - 12, 4)
		} else if (ahead > 45) {
			const wind = Number.min(34, (ahead - 45) * 0.2) * dt
			this.mine.rider.along += wind
			if (this.mine.rider.air) this.mine.rider.vs += wind
		}
	}

	// Arms up: land on me.
	private greet(dt: number) {
		this.think -= dt
		if (this.think > 0) return
		this.think = 0.05
		const rider = this.mine.rider
		if (!rider.air || rider.vy >= 4) return
		for (const friend of this.others(this.mine)) {
			if (
				rider.y - friend.rider.y > 2 &&
				Math.abs(friend.rider.s - rider.s) < 26 &&
				Math.abs(friend.rider.x - rider.x) < 10
			) {
				friend.wave(this.time + 0.25)
			}
		}
	}

	// A friend rides on where they really are, and is drawn on the way there.
	private accompany(friend: Figure, dt: number) {
		const drawn = friend.rider.spot()
		friend.rider.put(friend.really)
		this.carry(friend, dt)
		friend.glide(drawn, friend.really, dt)
	}

	// `wall` are seconds of the clock on the wall, `now` is the game's clock at the server, if there is one.
	step(wall: number, now = Option.none<number>()) {
		this.agree(Option.getOrElse(now, () => this.time))
		for (const friend of this.figures) {
			if (friend !== this.mine && !friend.isLost()) this.accompany(friend, wall)
		}
		this.mine.slow = this.stop > 0 ? 0 : this.slow
		if (this.stop > 0) {
			this.stop -= wall
			this.tie(wall)
			return
		}
		const dt = wall * this.slow
		this.missed.since += wall
		const steps = Number.max(1, Math.ceil(dt * 120))
		this.time += dt
		// A broken heart held the clock up here: it makes up for that a little later.
		Option.map(now, seconds => {
			this.time += (seconds - this.time) * (1 - Math.exp(-dt * 3))
		})
		this.steer(dt)
		this.stir(this.mine, dt)
		for (const _ of Array.range(1, steps)) {
			this.ride(this.mine, dt / steps)
			this.meet(this.mine, dt / steps)
		}
		this.play(this.mine, dt)
		this.gather(dt)
		this.greet(dt)
		this.friends.step(dt, [this.mine], this.lost())
		this.tie(dt)
		this.settle(dt)
	}

	// Bodies for the next picture, seen from `eye` (x, y and -s from `origin`).
	show(eye: Vector, origin: number, dt: number) {
		const tick = Math.floor(this.time * TICKS)
		for (const figure of this.figures) {
			// Somebody came or went: the rider wakes, or turns to stone again.
			const isPerson = this.isPerson(figure.place)
			if (dt > 0 && figure.person === (isPerson ? 0 : 1)) sparked(this, figure, 26)
			figure.person = clamp(figure.person + (isPerson ? dt : -dt) * 2.5, 0, 1)
			const away = length(figure.rider.x - eye[0], figure.rider.y + 1.5 - eye[1], origin - figure.rider.s - eye[2])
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
		for (const n of Array.range(first, first + 3)) {
			// It comes into sight long after this.
			const giant = this.giants.get(n)
			if (giant.s < this.mine.rider.s + 1100) this.clay.want(giant.body.figure)
		}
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
		for (const pieces of this.pieces) pieces.step(dt, this.land, this.mine.rider.s - 60)
		this.pieces = Array.filter(this.pieces, pieces => !pieces.isGone())
		this.shake *= Math.exp(-dt * 6)
		this.slow = quicker(this.slow, dt)
	}
}
