// What the cover is doing: it stands over the opening, lifts once, and is there again whenever the play has to wait.
import {Effect, Fiber, FiberHandle, MutableRef, Option, Schema} from 'effect'

import type {Wait} from './sitting.ts'

// While it is `clear` the picture shows through. Once it is over, only a fresh page helps.
const Phase = Schema.Literals(['clear', 'fills', 'opening', 'over', 'play'])
// As the style sheet names it.
export type Look = typeof Look.Type
const Look = Schema.Literals(['', 'clear', 'done', 'opening', 'paused'])

type State = {readonly phase: typeof Phase.Type; readonly wait: Option.Option<typeof Wait.Type>}

export type CoverOptions = {
	readonly clears: Effect.Effect<void>
	readonly fills: Effect.Effect<void>
	readonly shows: (look: Look) => void
}

// In play it is always gone, or there because something is waited for.
function lookOf(state: State) {
	if (state.phase === 'clear') return 'clear'
	if (state.phase === 'play') return Option.isSome(state.wait) ? 'paused' : 'done'
	return Option.isSome(state.wait) ? 'opening' : ''
}

export const makeCover = Effect.fnUntraced(function* (options: CoverOptions) {
	const lift = yield* FiberHandle.make<void>()
	const state = MutableRef.make<State>({phase: 'opening', wait: Option.none()})

	function becomes(next: State) {
		state.current = next
		options.shows(lookOf(next))
	}
	function is(phase: typeof Phase.Type) {
		return state.current.phase === phase
	}
	// Whatever comes between ends the lift: from then on it is in play, or over.
	const lifts = Effect.gen(function* () {
		if (!is('opening')) return
		becomes({phase: 'fills', wait: Option.none()})
		yield* options.fills
		if (!is('fills')) return
		becomes({phase: 'clear', wait: Option.none()})
		yield* options.clears
		if (is('clear')) becomes({phase: 'play', wait: Option.none()})
	})

	return {
		ends(wait: Option.Option<typeof Wait.Type>) {
			becomes({phase: 'over', wait})
		},
		is,
		// It lifts by itself: graphics that are lost meanwhile take whoever waits for it with them, but not the lift.
		lifts: Effect.asVoid(Effect.flatMap(FiberHandle.run(lift, lifts, {onlyIfMissing: true}), Fiber.await)),
		rises() {
			becomes({phase: state.current.phase, wait: Option.none()})
		},
		sits(wait: typeof Wait.Type) {
			becomes({phase: is('fills') || is('clear') ? 'play' : state.current.phase, wait: Option.some(wait)})
		},
		get wait() {
			return state.current.wait
		}
	}
})
