// One worker and what it still owes. One that failed gives way to another.
import {MutableHashMap, Option, Predicate} from 'effect'

import type {Hired, Work} from './workers.ts'

import {Retries, WORKER} from '#stage/retries.ts'

export class Workshop<W extends Work<unknown, unknown>> {
	// What is asked for and not made yet.
	private readonly owed = MutableHashMap.empty<string, W['message']>()
	private readonly make: (fails: (now: number) => void) => Hired<W>
	private readonly retries = new Retries(WORKER)
	private worker = Option.none<Hired<W>>()
	// When the next one may be made.
	private notBefore = -Infinity

	constructor(make: (fails: (now: number) => void) => Hired<W>) {
		this.make = make
	}

	// Asks once for each piece of work. The next worker is asked for all that a failed one still owed.
	ask(work: string, now: number, message: W['message']) {
		const standing = Option.getOrUndefined(this.worker)
		if (Predicate.isNotUndefined(standing) && MutableHashMap.has(this.owed, work)) return
		MutableHashMap.set(this.owed, work, message)
		if (Predicate.isNotUndefined(standing)) standing.send(message, [])
		else if (now >= this.notBefore) this.open()
	}

	answers(work: string) {
		this.retries.works()
		MutableHashMap.remove(this.owed, work)
	}

	close() {
		Option.map(this.worker, worker => {
			worker.terminate()
		})
		this.worker = Option.none()
		this.notBefore = Infinity
	}

	private open() {
		const made = this.make(now => {
			this.worker = Option.none()
			this.notBefore = now + Option.getOrElse(this.retries.next(), () => Infinity)
		})
		this.worker = Option.some(made)
		for (const message of MutableHashMap.values(this.owed)) made.send(message, [])
	}
}
