// The one worker that makes the sounds. One that does not load or crashes gives way to another.
import {MutableHashSet, Number, Option} from 'effect'

import {smaller} from '#rules/math.ts'

export class Workshop<W extends {readonly terminate: () => void}> {
	// What the worker was asked for and may still owe.
	private readonly asked = MutableHashSet.empty<string>()
	private readonly make: (fails: (now: number) => void) => W
	private worker = Option.none<{readonly at: W}>()
	private failures = 0
	// When the next one may be made.
	private notBefore = -Infinity

	constructor(make: (fails: (now: number) => void) => W) {
		this.make = make
	}

	// Asks once for each piece of work, and again of the next worker if this one fails.
	ask(work: string, now: number, send: (worker: W) => void) {
		if (MutableHashSet.has(this.asked, work) || now < this.notBefore) return
		const worker = Option.getOrElse(this.worker, () => {
			const made = {at: this.make(at => this.fail(made, at))}
			this.worker = Option.some(made)
			return made
		})
		MutableHashSet.add(this.asked, work)
		send(worker.at)
	}

	answers() {
		this.failures = 0
	}

	close() {
		this.stop()
		this.notBefore = Infinity
	}

	// Each time after twice the wait.
	private fail(worker: {readonly at: W}, now: number) {
		if (!Option.exists(this.worker, one => one === worker)) return
		this.stop()
		this.notBefore = now + smaller(30_000, 500 * 2 ** this.failures)
		this.failures = Number.increment(this.failures)
	}

	private stop() {
		Option.map(this.worker, worker => {
			worker.at.terminate()
		})
		this.worker = Option.none()
		MutableHashSet.clear(this.asked)
	}
}
