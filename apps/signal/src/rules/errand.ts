// Work done a piece at a time ahead of need, or all at once by whoever needs its result now. Either way it comes out the
// same, so nobody has to know how far it got.
import {Option} from 'effect'

export class Errand<A> {
	private result = Option.none<A>()
	private readonly work: Iterator<unknown, A>
	constructor(work: Iterator<unknown, A>) {
		this.work = work
	}
	// Do one piece; says whether anything is left.
	step() {
		if (Option.isSome(this.result)) return false
		const next = this.work.next()
		if (next.done === true) this.result = Option.some(next.value)
		return next.done !== true
	}
	get value() {
		while (Option.isNone(this.result)) this.step()
		return this.result.value
	}
}

// Another errand as part of this one.
export function* finish(errand: Errand<unknown>) {
	while (errand.step()) yield
}
