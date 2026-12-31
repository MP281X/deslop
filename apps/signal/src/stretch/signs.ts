// Signs of life of the opening: bytes that came, a program built, a job done. What shows none for too long is begun anew.
import {Effect, Function, MutableRef, Number, Option} from 'effect'

// The browser's next request for a picture. A covered window or a sleeping screen makes none, whatever `document.hidden` says.
export const pictured = Effect.callback<void>((resume, signal) => {
	const id = requestAnimationFrame(() => {
		resume(Effect.void)
	})
	signal.addEventListener('abort', () => {
		cancelAnimationFrame(id)
	})
})

// One second of being looked at.
export const watched = Effect.andThen(Effect.sleep('1 second'), pictured)

// Ends after four looks in a row, two seconds, that found no picture. A page that only froze misses one.
export const unseen = Effect.suspend(() => {
	const missed = MutableRef.make(0)
	return Effect.timeoutOption(pictured, '500 millis').pipe(
		Effect.tap(drawn => {
			missed.current = Option.isSome(drawn) ? 0 : Number.increment(missed.current)
			return Option.isSome(drawn) ? Effect.sleep('500 millis') : Effect.void
		}),
		Effect.repeat({until: () => missed.current === 4})
	)
})

// Runs `act` in the event itself when the page is hidden or closed: a phone may never come back to it.
export function onLeave(act: () => void) {
	return Effect.map(Effect.abortSignal, signal => {
		document.addEventListener(
			'visibilitychange',
			() => {
				if (document.hidden) act()
			},
			{signal}
		)
		addEventListener('pagehide', act, {signal})
	})
}

// Runs `gone` each time nobody has looked at the page for a while, hidden or not, and `back` with its next picture.
export function whileUnseen(gone: () => void, back: () => void = Function.constVoid) {
	return unseen.pipe(
		Effect.andThen(Effect.sync(gone)),
		Effect.andThen(pictured),
		Effect.andThen(Effect.sync(back)),
		Effect.forever,
		Effect.forkScoped
	)
}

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

// Fails once nothing was counted for so many seconds of being looked at.
export const standsStill = Effect.fn('Signs.standsStill')(function* (
	what: string,
	signs: MutableRef.MutableRef<number>,
	seconds: number
) {
	const seen = {count: signs.current, still: 0}
	while (seen.still < seconds) {
		yield* watched
		seen.still = signs.current === seen.count ? Number.increment(seen.still) : 0
		seen.count = signs.current
	}
	return yield* Effect.fail(new StoodStill(what))
})
