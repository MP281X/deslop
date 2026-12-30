// The one worker that makes the sounds. One that does not load or crashes gives way to another.
import {MutableHashMap, Number, Option, Predicate} from 'effect'

import {smaller} from '#rules/math.ts'

export class Workshop<W extends {readonly terminate: () => void}> {
	// What is asked for and not made yet, and how to ask for it.
	private readonly owed = MutableHashMap.empty<string, (worker: W) => void>()
	private readonly make: (fails: (now: number) => void) => W
	private worker = Option.none<{readonly at: W}>()
	private failures = 0
	// When the next one may be made.
	private notBefore = -Infinity

	constructor(make: (fails: (now: number) => void) => W) {
		this.make = make
	}

	// Asks once for each piece of work. The next worker is asked for all that a failed one still owed.
	ask(work: string, now: number, send: (worker: W) => void) {
		const standing = Option.getOrUndefined(this.worker)
		if (Predicate.isNotUndefined(standing) && MutableHashMap.has(this.owed, work)) return
		MutableHashMap.set(this.owed, work, send)
		if (Predicate.isNotUndefined(standing)) send(standing.at)
		else if (now >= this.notBefore) this.open()
	}

	answers(work: string) {
		this.failures = 0
		MutableHashMap.remove(this.owed, work)
	}

	close() {
		this.stop()
		this.notBefore = Infinity
	}

	private open() {
		const made = {at: this.make(at => this.fail(made, at))}
		this.worker = Option.some(made)
		for (const send of MutableHashMap.values(this.owed)) send(made.at)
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
	}
}
