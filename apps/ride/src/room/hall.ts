// One game on the server: the same rules as on the phones, for four riders. People say where they are, the computer rides the empty places here, and what counts for everybody gets its order here. It rides on only when a phone asks, up to the moment it asks for.
import {Array, Function, Number, Option, Order, Predicate, Queue, pipe} from 'effect'

import {AHEAD, Deed, Moved, News, TODAY, Welcome} from './contract.ts'
import type {Change, GameState, Join, Key, Mark, Move, Word} from './contract.ts'

import type {Figure} from '#game/figure.ts'
import {Friends} from '#game/friends.ts'
import {Game, STEP} from '#game/game.ts'
import {PARTS} from '#giants/crowd.ts'
import type {Giant} from '#giants/giant.ts'

// Longer than this nobody asked, so nobody rode.
const PAUSE = 10
// What a bad line held up for longer says less than how the rider went on here meanwhile.
const STALE = 1
// A change begins so many seconds after it was made, when every phone has heard of it.
const SOON = 0.6
// How much news a phone may miss and still hear.
const LOG = 64

const AHEADMOST = Order.mapInput(Order.Number, (figure: Figure) => figure.rider.s)
const LONGEST = Order.mapInput(Order.Number, (seat: Seat) => seat.figure.silent)

// What one phone hears.
export type Line = Queue.Queue<News | Welcome>

// Somebody has it until they are lost, and a line while they are connected. Who comes back with the key gets it again, unless somebody else sat down meanwhile.
class Seat {
	readonly figure: Figure
	isTaken = false
	private key = Option.none<typeof Key.Type>()
	line = Option.none<Line>()
	// The last of their deeds that counted.
	count = 0

	constructor(figure: Figure) {
		this.figure = figure
	}

	isOf(join: Join) {
		return Option.contains(this.key, join.key)
	}

	// Whoever has no key counts from the start.
	give(join: Join, line: Line) {
		this.count = this.isOf(join) ? Number.min(this.count, join.count) : 0
		this.isTaken = true
		this.key = Option.some(join.key)
		this.line = Option.some(line)
	}

	say(news: News | Welcome) {
		Option.map(this.line, line => Queue.offerUnsafe(line, news))
	}

	leave(line: Line) {
		this.line = Option.filter(this.line, own => own !== line)
	}

	free() {
		this.isTaken = false
		this.line = Option.none()
	}

	// Each deed counts once, however often the phone says it.
	counts(count: number) {
		if (count <= this.count) return false
		this.count = count
		return true
	}
}

export class Hall extends Game {
	private readonly seats: Array.NonEmptyReadonlyArray<Seat>
	private readonly friends = new Friends(this)
	private log: readonly News[] = []
	// What the clock on the wall said when the game began.
	private began = 0
	// Whether the menu changed here since somebody brought this game along.
	private isChanged = false
	// Rules heard here come from phones, which tell everybody themselves.
	override readonly tell = Function.constVoid
	override readonly isNear = Function.constFalse

	// A game goes on from what the first phone knows of it. `now` are seconds of the clock on the wall, here and below.
	constructor(join: Join, now: number) {
		super(join.ride.run, TODAY, 1)
		this.seats = Array.map(this.figures, figure => new Seat(figure))
		this.resume(join.ride, now)
		this.figure(join.place).take(join.mark)
		this.sit([])
	}

	private resume(ride: GameState, now: number) {
		this.load(ride)
		this.began = now - this.time
		this.log = []
	}

	// Nobody was here for so many seconds.
	isLeft(now: number, seconds: number) {
		return now - this.began - this.time > seconds && Array.every(this.seats, seat => Option.isNone(seat.line))
	}

	// How well it suits a phone: it has a seat here, rode in this game, or finds somebody here. 0 is no place at all.
	suits(join: Join) {
		const seat = Option.getOrUndefined(this.free(join))
		if (Predicate.isUndefined(seat)) return 0
		if (seat.isOf(join)) return 4
		if (this.run === join.ride.run) return 3
		return Array.some(this.seats, one => Option.isSome(one.line)) ? 2 : 1
	}

	// Its own seat, one the computer rides, or that of whoever is gone the longest: maybe the same phone without its key.
	private free(join: Join) {
		const open = Array.filter(this.seats, seat => !seat.isTaken)
		const left = Array.filter(this.seats, seat => Option.isNone(seat.line))
		return pipe(
			this.seats,
			Array.findFirst(seat => seat.isOf(join)),
			Option.orElse(() => Array.findFirst(open, seat => seat.figure.place === join.place)),
			Option.orElse(() => Array.head(open)),
			Option.orElse(() => (Array.isArrayNonEmpty(left) ? Option.some(Array.max(left, LONGEST)) : Option.none()))
		)
	}

	enter(join: Join, now: number, line: Line) {
		this.until(now)
		const isSame = join.ride.run === this.run
		// The first one back at a new server may have left before this one, who knows more. What was changed here since counts more.
		const isNewer = isSame && !this.isChanged && join.ride.heard > this.heard
		if (isNewer) this.resume(join.ride, now)
		const late = this.time - join.ride.seconds
		return Option.map(this.free(join), seat => {
			if (isSame && join.isLive && (late < STALE || !seat.isOf(join))) this.put(seat.figure, join.mark, late)
			else seat.figure.hear()
			// What was done to whoever had this seat before is nothing to this one.
			const isBack = isSame && join.isLive && seat.isOf(join)
			seat.give(join, line)
			this.count()
			// What it broke while the line was gone, and when.
			if (isSame) {
				for (const heart of Array.filter(join.ride.won, won => Option.isNone(this.heart(won.giant)))) {
					this.win(heart)
					this.smash(heart.giant * PARTS, seat.figure)
				}
				for (const giant of join.ride.broke) this.smash(giant, seat.figure)
			}
			// The computer's riders come along at once.
			this.tick(STEP)
			for (const one of isNewer ? this.seats : [seat]) {
				this.welcome(one, isBack ? Number.max(0, this.heard - join.ride.heard) : 0)
			}
		})
	}

	// Of the last news only what was done to a rider who rode on elsewhere is missing: the rest is in the game it gets.
	private welcome(seat: Seat, late: number) {
		const missed = pipe(
			Array.takeRight(this.log, late),
			Array.filter(News.isAnyOf(['Said'])),
			Array.filter(said => said.word.to === seat.figure.place && said.place !== seat.figure.place)
		)
		seat.say(
			Welcome.make({
				marks: Array.map(this.figures, figure => figure.mark()),
				missed,
				people: this.people,
				place: seat.figure.place,
				ride: this.save()
			})
		)
	}

	// The line is gone. The seat stays theirs until they are lost.
	leave(line: Line) {
		for (const seat of this.seats) seat.leave(line)
	}

	// Where this phone's rider is and what it did. The answer is where everybody is.
	answer(line: Line, move: Move, now: number) {
		this.until(now)
		return pipe(
			this.seats,
			Array.findFirst(seat => Option.contains(seat.line, line)),
			Option.map(seat => {
				const late = this.time - move.seconds
				if (late < STALE) this.put(seat.figure, move.mark, late)
				else seat.figure.hear()
				for (const told of move.deeds) if (seat.counts(told.count)) this.judge(told.deed, seat.figure)
				return Moved.make({
					count: seat.count,
					heard: this.heard,
					marks: Array.map(this.others(seat.figure), other => other.mark()),
					people: this.people,
					seconds: this.time
				})
			})
		)
	}

	private put(figure: Figure, mark: Mark, late: number) {
		figure.take(mark)
		this.catchUp(figure, late)
	}

	private count() {
		this.sit(Array.flatMap(this.seats, seat => (seat.isTaken ? [seat.figure.place] : [])))
	}

	private announce(news: News) {
		this.heard = Number.increment(this.heard)
		this.log = Array.takeRight([...this.log, news], LOG)
		for (const seat of this.seats) seat.say(news)
	}

	// The first one counts.
	private smash(broken: number, by: Figure) {
		const loose = this.giants.read(broken)
		this.shatter(loose.giant, by, loose.part)
	}

	// The computer's riders knock parts out here too.
	protected override shatter(giant: Giant, by: Figure, part = 0) {
		if (!super.shatter(giant, by, part)) return false
		const heart = pipe(
			this.heart(giant.n),
			Option.filter(() => part === 0),
			Option.getOrElse(() => ({at: this.time, place: by.place}))
		)
		this.announce(News.cases.Broke.make({at: heart.at, giant: giant.n * PARTS + part, place: heart.place}))
		return true
	}

	private judge(deed: Deed, by: Figure) {
		Deed.match(deed, {
			Broke: broke => {
				this.smash(broke.giant, by)
			},
			Changed: changed => {
				this.plan(changed.change)
			},
			Said: said => {
				this.pass(said.word, by)
			}
		})
	}

	// Everybody hears of a change before it begins, and nobody has been where the new land lies.
	private plan(change: Change) {
		const from = Array.max(this.figures, AHEADMOST).rider.s + AHEAD
		const news = News.cases.Changed.make({at: this.time + SOON, change, from})
		this.coming = [...this.coming, news]
		this.isChanged = true
		this.announce(news)
	}

	private pass(word: Word, by: Figure) {
		this.obey(word, by.place)
		this.announce(News.cases.Said.make({place: by.place, word}))
	}

	private until(now: number) {
		const time = now - this.began
		if (time - this.time > PAUSE) this.time = time
		while (time - this.time > 0.001) this.tick(Number.min(STEP, time - this.time))
	}

	private tick(dt: number) {
		this.time += dt
		this.agree(this.time)
		const gone = Array.filter(this.seats, seat => seat.isTaken && seat.figure.isLost())
		for (const seat of gone) seat.free()
		if (Array.isArrayNonEmpty(gone)) this.count()
		const people = Array.map(this.people, place => this.figure(place))
		if (!Array.isArrayNonEmpty(people)) return
		for (const person of people) this.carry(person, dt)
		this.tie(dt)
		this.stir(people[0], dt)
		// With only one person in the game, a broken heart slows it for all four.
		const slow = people.length === 1 ? people[0].slow : 1
		const computers = Array.filter(this.figures, figure => !this.isPerson(figure.place))
		for (const computer of computers) computer.slow = slow
		if (slow > 0) this.friends.step(dt * slow, people, computers)
	}
}
