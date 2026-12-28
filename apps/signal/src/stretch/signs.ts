// Signs of life of the opening: bytes that came, a program built, a job done. What shows none for too long is begun anew.
import {Effect, MutableRef} from 'effect'

// Everything the opening waits for counts here.
export const SIGNS = MutableRef.make(0)

// Tells the cover that the line or the server keeps the opening waiting, or that it is back.
export function tellTrouble(detail: string) {
	dispatchEvent(new CustomEvent('trouble', {detail}))
}

export class StoodStill {
	readonly _tag = 'StoodStill'
	readonly message: string
	constructor(what: string) {
		this.message = `${what} stood still`
	}
}

// Fails once nothing was counted for so many seconds. A page put away waits for nothing.
export const standsStill = Effect.fn('Signs.standsStill')(function* (
	what: string,
	signs: MutableRef.MutableRef<number>,
	seconds: number
) {
	const seen = {count: signs.current, still: 0}
	while (seen.still < seconds) {
		yield* Effect.sleep('1 second')
		if (signs.current !== seen.count) {
			seen.count = signs.current
			seen.still = 0
		} else if (!document.hidden) {
			seen.still += 1
		}
	}
	return yield* Effect.fail(new StoodStill(what))
})
