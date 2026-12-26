// One place in a game on the server, and the line of whoever has it.
import {Array, Deferred, Effect, Number, Option, Predicate, Queue} from 'effect'

import {Moved, SignalError} from './contract.ts'
import type {Join, Key, Mark, Move, News, Welcome} from './contract.ts'

import {HZ} from '#rules/timings.ts'

// Seconds without a message before a seat is free again.
const LOST = 6
// Whoever asks again after so long gets an answer at once.
const PATIENT = 0.16
// How many of the last marks somebody who joins still hears of: the enemy is worked out again from them.
const RECENT = 2 * HZ

export type Line = Queue.Queue<Welcome>
export type Asked = {readonly answer: Deferred.Deferred<Moved, SignalError>; readonly move: Move}
type Waiting = {readonly answer: Asked['answer']; readonly from: number}

export class Seat {
	counted = 0
	isTaken = false
	key = Option.none<typeof Key.Type>()
	line = Option.none<Line>()
	marks: readonly Mark[] = []
	picked = 0
	silent = 0
	readonly id: number

	private asked: readonly Waiting[] = []
	private last = 0
	private news: readonly News[] = []

	constructor(id: number) {
		this.id = id
	}

	isOf(join: Join) {
		return Option.exists(this.key, key => Array.contains(join.keys, key))
	}

	give(join: Join, line: Line) {
		if (!this.isOf(join)) {
			this.counted = 0
			this.marks = []
		}
		this.picked = 0
		this.isTaken = true
		this.dismiss()
		this.silent = 0
		this.key = Option.some(Array.headNonEmpty(join.keys))
		this.line = Option.some(line)
	}

	leave(line: Line) {
		if (Option.contains(this.line, line)) this.dismiss()
		this.line = Option.filter(this.line, own => own !== line)
	}

	// Nobody will answer these any more.
	private dismiss() {
		for (const one of this.asked) {
			Deferred.doneUnsafe(one.answer, Effect.fail(SignalError.make({message: 'This seat is somebody else’s now'})))
		}
		this.asked = []
	}

	// Whether whoever sat here has just been given up.
	wait(seconds: number) {
		if (!this.isTaken) return false
		this.silent += seconds
		if (this.silent <= LOST) return false
		this.isTaken = false
		this.line = Option.none()
		this.marks = []
		this.dismiss()
		return true
	}

	welcome(welcome: Welcome) {
		this.news = []
		Option.map(this.line, line => Queue.offerUnsafe(line, welcome))
	}

	tell(news: News) {
		if (Option.isSome(this.line)) this.news = [...this.news, news]
	}

	// A message came, and whether it waited too long to wait again.
	ask(answer: Asked['answer'], now: number) {
		const isLate = now - this.last > PATIENT
		this.last = now
		this.silent = 0
		this.asked = [...this.asked, {answer, from: now}]
		return isLate
	}

	// Whether this one is new; whatever was told again counts once.
	counts(n: number) {
		if (n <= this.counted) return false
		this.counted = n
		return true
	}

	picks(n: number) {
		if (n <= this.picked) return false
		this.picked = n
		return true
	}

	forget() {
		this.marks = []
	}

	mark(mark: Mark) {
		this.marks = [...Array.filter(this.marks, one => one.tick > mark.tick - RECENT && one.tick < mark.tick), mark]
	}

	// Answers the oldest question once more than `spare` of them wait.
	answer(
		spare: number,
		now: number,
		told: {readonly seconds: number; readonly settled: Moved['settled']; readonly world: Moved['world']}
	) {
		const first = this.asked[0]
		if (Predicate.isUndefined(first) || this.asked.length <= spare) return
		this.asked = Array.drop(this.asked, 1)
		const news = this.news
		this.news = []
		Deferred.doneUnsafe(
			first.answer,
			Effect.succeed(Moved.make({...told, counted: this.counted, news, waited: Number.max(0, now - first.from)}))
		)
	}
}
