// The one counter of tries in a row that did not work: how long until the next one, and when to give up.
import {Effect, Number, Option} from 'effect'

export type Policy = {
	// Milliseconds until the first try anew.
	readonly first: number
	readonly longest: number
	readonly times: number
	// How much longer each wait is than the one before.
	readonly timesLonger: number
}

// A lost graphics device is back within seconds. What fails longer needs a fresh page.
export const GRAPHICS: Policy = {first: 200, longest: 3200, times: 3, timesLonger: 4}
// What the play goes on without: the body of an enemy who came later, the pages of an admin.
export const LATER: Policy = {first: 1000, longest: 30_000, times: Infinity, timesLonger: 2}
// The next worker for what a failed one still owed.
export const WORKER: Policy = {first: 500, longest: 30_000, times: Infinity, timesLonger: 2}
// The line to the lobby, for as long as somebody looks at the page.
export const LINE: Policy = {first: 350, longest: 4000, times: Infinity, timesLonger: 2}

export class Retries {
	private readonly policy: Policy
	private inARow = 0

	constructor(policy: Policy) {
		this.policy = policy
	}

	get failures() {
		return this.inARow
	}

	works() {
		this.inARow = 0
	}

	// Milliseconds until the next try. None once too many in a row failed.
	next() {
		const wait = Number.min(this.policy.longest, this.policy.first * this.policy.timesLonger ** this.inARow)
		this.inARow = Number.increment(this.inARow)
		return this.inARow > this.policy.times ? Option.none<number>() : Option.some(wait)
	}
}

// Waits for the next try, and loads the page anew if the server has another version by then.
export const takeTurn = Effect.fn('Retries.takeTurn')(<R>(retries: Retries, renew: Effect.Effect<void, never, R>) =>
	Option.match(retries.next(), {onNone: () => Effect.never, onSome: wait => Effect.andThen(Effect.sleep(wait), renew)})
)
