// One game on the server, for 1 to 8 of us. Everybody plays their own knight; what they do to the enemy is filed here under the step it was done at, and the enemy worked out from it is everybody's.
import {Array, Deferred, Effect, Function, Number, Option, Order, pipe} from 'effect'

import {CROWD, Game, News, SignalError, Welcome} from './contract.ts'
import type {Choice, Join, Move} from './contract.ts'
import {traceOf} from './mark.ts'
import {Seat} from './seat.ts'
import type {Asked, Line} from './seat.ts'

import {PLACES} from '#places/list.ts'
import {newFoe} from '#rules/foe.ts'
import type {Deed, Foe} from '#rules/foe.ts'
import {Timeline} from '#rules/timeline.ts'
import {HZ, ticksIn} from '#rules/timings.ts'

// So far back a deed still counts at the moment it was done.
const BACK = ticksIn(1)
// No honest clock is so far ahead.
const AHEAD = ticksIn(0.5)
// So many questions of each stay unanswered, so there is always one to answer when something happens.
const WAITING = 2
const LONGEST_SILENT = Order.mapInput(Order.Number, (seat: Seat) => seat.silent)

export class Hall {
	readonly run: typeof Game.Type.run
	private readonly began: number
	private choice: Choice
	private readonly seats = Array.makeBy(CROWD, index => new Seat(Number.increment(index)))
	private seconds: number
	private timeline: Timeline

	constructor(join: Join, now: number) {
		const game: Game = join.game
		this.run = game.run
		this.began = now - game.seconds
		this.choice = game.choice
		this.seconds = game.seconds
		this.timeline = new Timeline(PLACES[game.choice.world], game.settled.foe, game.settled.tick, BACK)
		this.timeline.advance(this.tick)
	}

	private get tick() {
		return Math.floor(this.seconds * HZ)
	}

	private get isEmpty() {
		return Array.every(this.seats, seat => Option.isNone(seat.line))
	}

	isLeft(now: number, seconds: number) {
		return this.isEmpty && now - this.began - this.seconds > seconds
	}

	// Gives up on whoever was silent for too long, before somebody new looks for a seat.
	clear(now: number) {
		if (!this.isEmpty) this.until(now)
	}

	// How well somebody fits in here; 0 is not at all.
	suits(join: Join) {
		return Option.match(this.free(join), {
			onNone: Function.constant(0),
			onSome: seat => {
				if (seat.isOf(join)) return 4
				if (this.run === join.game.run) return 3
				return this.isEmpty ? 1 : 2
			}
		})
	}

	private free(join: Join) {
		const left = Array.filter(this.seats, seat => seat.isTaken && Option.isNone(seat.line))
		return pipe(
			this.seats,
			Array.findFirst(seat => seat.isOf(join)),
			Option.orElse(() => Array.findFirst(this.seats, seat => !seat.isTaken)),
			Option.orElse(() => (Array.isArrayNonEmpty(left) ? Option.some(Array.max(left, LONGEST_SILENT)) : Option.none()))
		)
	}

	enter(join: Join, now: number, line: Line) {
		this.until(now)
		Option.map(this.free(join), seat => {
			if (!seat.isOf(join)) this.timeline.forget(seat.id)
			seat.give(join, line)
			this.welcome(seat)
		})
	}

	private welcome(to: Seat) {
		const others = Array.filter(this.seats, seat => seat.isTaken)
		to.welcome(
			Welcome.make({
				counted: to.counted,
				game: Game.make({choice: this.choice, run: this.run, seconds: this.seconds, settled: this.timeline.settled}),
				news: [
					...Array.flatMap(others, seat => Array.map(seat.marks, mark => News.cases.Moved.make({mark, seat: seat.id}))),
					...Array.map(this.timeline.filed, deed => News.cases.Done.make({deed}))
				],
				picked: to.picked,
				seat: to.id
			})
		)
	}

	leave(line: Line) {
		for (const seat of this.seats) seat.leave(line)
	}

	hear(line: Line, asked: Asked, now: number) {
		this.until(now)
		pipe(
			this.seats,
			Array.findFirst(seat => Option.contains(seat.line, line)),
			Option.match({
				onNone: () => {
					Deferred.doneUnsafe(asked.answer, Effect.fail(SignalError.make({message: 'Join a game first'})))
				},
				onSome: seat => {
					const isLate = seat.ask(asked.answer, now)
					this.follow(seat, asked.move, now)
					this.answer(seat, isLate ? 0 : WAITING, now)
				}
			})
		)
	}

	private follow(seat: Seat, move: Move, now: number) {
		pipe(
			move.pick,
			Option.filter(pick => seat.picks(pick.n)),
			Option.map(pick => {
				this.pick(pick.choice)
			})
		)
		if (move.world !== this.choice.world) return
		if (move.mark.tick <= this.tick + AHEAD) {
			seat.mark(move.mark)
			this.timeline.trace(traceOf(seat.id, move.mark))
			const news = News.cases.Moved.make({mark: move.mark, seat: seat.id})
			for (const other of this.seats) if (other !== seat) other.tell(news)
		}
		const deeds = Array.filter(move.deeds, deed => seat.counts(deed.n))
		for (const deed of deeds) this.file(seat, deed)
		this.timeline.advance(this.tick)
		for (const other of this.seats) {
			if (other !== seat) this.answer(other, Array.isArrayNonEmpty(deeds) ? 0 : 1, now)
		}
	}

	private file(seat: Seat, deed: Deed) {
		const filed = this.timeline.hearLate({...deed, by: seat.id})
		const news = News.cases.Done.make({deed: filed})
		for (const one of this.seats) if (one !== seat || filed.tick !== deed.tick) one.tell(news)
	}

	private pick(choice: Choice) {
		if (choice.world !== this.choice.world) {
			const foe: Foe = this.timeline.foe
			const place = PLACES[choice.world]
			this.timeline = new Timeline(place, {...newFoe(place, foe.dice), blow: foe.blow}, this.tick, BACK)
			for (const seat of this.seats) seat.forget()
		}
		this.choice = choice
		for (const seat of this.seats) this.welcome(seat)
	}

	private answer(seat: Seat, spare: number, now: number) {
		seat.answer(spare, now, {seconds: this.seconds, settled: this.timeline.settled, world: this.choice.world})
	}

	private until(now: number) {
		const seconds = Number.max(this.seconds, now - this.began)
		for (const seat of this.seats) if (seat.wait(seconds - this.seconds)) this.timeline.forget(seat.id)
		this.seconds = seconds
		this.timeline.advance(this.tick)
	}
}
