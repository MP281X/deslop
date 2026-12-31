// The cover of the opening: its figure comes together with the work, and sits down whenever the work or the line stands still.
import {Effect, FiberHandle, MutableRef, Number, Option, String} from 'effect'

import {makeCover} from './cover.ts'
import {cutFigure, find} from './cutout.ts'
import {Score} from './score.ts'
import type {Wait} from './sitting.ts'
import {makeSitting} from './sitting.ts'

import {StoodStill, pictured} from '#stretch/signs.ts'

const GPU_RE = /WebGPU (?:is unavailable|adapter unavailable|shader-f16 feature unavailable)/iu

export type Recovering = {readonly full: boolean; readonly line: boolean; readonly lost: boolean}
export type OpeningScreen = {
	// Nothing goes on by itself any more, in play neither: only a fresh page does.
	readonly ends: (reason: string) => void
	readonly fault: (reason: string) => void
	readonly finish: Effect.Effect<void>
	readonly progress: (ratio: number) => void
	readonly recovering: (now: Recovering) => void
	readonly rest: (wait: typeof Wait.Type) => void
	// The figure sits there and waits.
	readonly rests: () => boolean
}

export const startOpening = Effect.fnUntraced(function* () {
	const amount = yield* find('amount')
	const brush = yield* find('brush')
	const element = yield* find('cover')
	const scene = yield* find('actor')
	const still = matchMedia('(prefers-reduced-motion: reduce)').matches
	const parts = yield* cutFigure(scene)
	const sitting = yield* makeSitting({still})
	scene.append(brush, yield* find('torn'), yield* find('rest'))
	const score = new Score({bar: amount, parts, still})
	const cover = yield* makeCover({
		clears: still ? Effect.void : Effect.sleep('300 millis'),
		// A bar the browser holds still never ends.
		fills: Effect.tryPromise({
			catch: () => new StoodStill('The opening bar'),
			try: () => score.goesTo(1).finished
		}).pipe(
			Effect.timeout('2 seconds'),
			Effect.ignore({log: 'Debug', message: 'Opening bar animation cancelled'}),
			Effect.andThen(Effect.sync(() => brush.setAttribute('aria-valuenow', '100')))
		),
		shows: look => {
			element.className = look
		}
	})
	// A line that broke for a moment is back before anybody needs to know of it.
	const grace = yield* FiberHandle.makeRuntime<never>()
	const lost = MutableRef.make(false)

	function sits(wait: typeof Wait.Type) {
		score.hold()
		element.dataset['rest'] = wait
		document.body.classList.add('on')
		sitting.sits(wait, {already: Option.isSome(cover.wait), share: score.share})
	}
	function rest(wait: typeof Wait.Type) {
		if (cover.is('over') || Option.contains(cover.wait, wait)) return
		sits(wait)
		cover.sits(wait)
	}
	function rises() {
		if (cover.is('over') || Option.isNone(cover.wait)) return
		cover.rises()
		delete element.dataset['rest']
		sitting.rises()
		score.goesOn()
	}

	addEventListener('trouble', event => {
		if (!cover.is('opening') || !(event instanceof CustomEvent)) return
		if (event.detail === 'back') rises()
		else rest(event.detail === 'server' ? 'ours' : 'line')
	})
	element.addEventListener('pointerdown', () => {
		if (cover.is('over') || Option.isNone(cover.wait)) return
		sitting.looksUp()
		// In play the line comes back by itself, and a full world gives its place to whoever stays.
		if (cover.is('opening') && !Option.contains(cover.wait, 'full')) dispatchEvent(new Event('again'))
	})

	function ends(reason: string) {
		if (cover.is('over')) return
		grace(Effect.void)
		// A browser that has played once can.
		if (cover.is('opening') && Option.isSome(String.match(reason, GPU_RE))) {
			sits('none')
			cover.ends(Option.some('none'))
			return
		}
		cover.ends(Option.none())
		document.body.classList.add('failed')
	}

	return {
		ends,
		fault(reason: string) {
			if (cover.is('opening')) ends(reason)
		},
		finish: Effect.andThen(
			Effect.sync(() => {
				if (cover.is('opening')) rises()
			}),
			cover.lifts
		),
		progress(ratio: number) {
			// Stream granular progress ticks continuously while capping before the final uncover.
			const goal = Number.clamp(ratio, {maximum: 0.96, minimum: 0})
			if (!cover.is('opening') || Option.isSome(cover.wait) || goal - score.goal < 0.01) return
			brush.setAttribute('aria-valuenow', `${Math.floor(goal * 100)}`)
			score.goesTo(goal)
		},
		recovering(now: Recovering) {
			if (now.full) {
				lost.current = false
				grace(Effect.void)
				rest('full')
				return
			}
			if (Option.contains(cover.wait, 'full')) rises()
			if (now.lost === lost.current) return
			lost.current = now.lost
			if (now.lost) {
				grace(
					Effect.sleep(now.line ? '350 millis' : '1 second').pipe(
						// The page itself may have stood still: only its next picture knows whether the line is back.
						Effect.andThen(pictured),
						Effect.andThen(
							Effect.sync(() => {
								rest(now.line ? 'line' : 'ours')
							})
						)
					)
				)
			} else {
				grace(Effect.void)
				rises()
			}
		},
		rest,
		rests: () => Option.isSome(cover.wait)
	} satisfies OpeningScreen
})
