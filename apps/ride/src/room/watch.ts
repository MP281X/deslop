// The game's clock on this phone: what the server's says now, as far as its answers tell. The one that came back quickest was held up least, so it knows best.
import {Array, Number, Order, pipe} from 'effect'

import {clamp} from '#rules/math.ts'

type Answer = {readonly ahead: number; readonly at: number; readonly took: number}

const QUICKEST = Order.mapInput(Order.Number, (answer: Answer) => answer.took)

export class Watch {
	private answers: readonly Answer[] = []
	// How far the server's clock is ahead of this phone's.
	private ahead = 0

	// Asked at `asked`, heard at `now`, and in between the server's clock said `seconds`.
	hear(asked: number, now: number, seconds: number) {
		const took = now - asked
		const isFirst = Array.isReadonlyArrayEmpty(this.answers)
		const heard = {ahead: seconds - asked - took / 2, at: now, took} satisfies Answer
		const answers = pipe(
			this.answers,
			Array.filter(answer => now - answer.at < 4),
			Array.append(heard)
		)
		this.answers = answers
		const off = Array.min(answers, QUICKEST).ahead - this.ahead
		this.ahead += isFirst || Math.abs(off) > 0.15 ? off : clamp(off, -0.002, 0.002)
	}

	// The first word of a game, until its first answer says how long words take.
	set(now: number, seconds: number) {
		this.answers = []
		this.ahead = seconds - now
	}

	read(now: number) {
		return Number.sum(now, this.ahead)
	}
}
