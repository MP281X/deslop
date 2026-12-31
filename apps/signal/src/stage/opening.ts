// The cover of the opening: its figure comes together with the work, and sits down whenever the work or the line stands still.
import {Effect, FiberHandle, MutableRef, Number, Option, Schema, String} from 'effect'

import {cutFigure, find} from './cutout.ts'
import {Score} from './score.ts'
import type {Wait} from './sitting.ts'
import {makeSitting} from './sitting.ts'

import {pictured} from '#stretch/signs.ts'

const GPU_RE = /WebGPU (?:is unavailable|adapter unavailable|shader-f16 feature unavailable)/iu

// The cover goes up once, after the opening. Once it is over, only a fresh page helps.
const Phase = Schema.Literals(['opening', 'over', 'play'])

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
	const cover = yield* find('cover')
	const scene = yield* find('actor')
	const still = matchMedia('(prefers-reduced-motion: reduce)').matches
	const parts = yield* cutFigure(scene)
	const sitting = yield* makeSitting({still})
	scene.append(brush, yield* find('torn'), yield* find('rest'))
	const score = new Score({bar: amount, parts, still})
	// The whole state of the cover: how far the page is, and what the figure sits and waits for.
	const state = MutableRef.make<{readonly phase: typeof Phase.Type; readonly wait: Option.Option<typeof Wait.Type>}>({
		phase: 'opening',
		wait: Option.none()
	})
	// A line that broke for a moment is back before anybody needs to know of it.
	const grace = yield* FiberHandle.makeRuntime<never>()
	const lost = MutableRef.make(false)

	function is(phase: typeof Phase.Type) {
		return state.current.phase === phase
	}

	function sits(phase: typeof Phase.Type, wait: typeof Wait.Type) {
		const already = Option.isSome(state.current.wait)
		state.current = {phase, wait: Option.some(wait)}
		score.hold()
		cover.className = phase === 'play' ? 'paused' : 'opening'
		cover.dataset['rest'] = wait
		document.body.classList.add('on')
		sitting.sits(wait, {already, share: score.share})
	}
	function rest(wait: typeof Wait.Type) {
		if (is('over') || Option.contains(state.current.wait, wait)) return
		sits(state.current.phase, wait)
	}
	function rises() {
		if (is('over') || Option.isNone(state.current.wait)) return
		state.current = {phase: state.current.phase, wait: Option.none()}
		delete cover.dataset['rest']
		cover.className = is('play') ? 'done' : ''
		sitting.rises()
		score.goesOn()
	}

	addEventListener('trouble', event => {
		if (!is('opening') || !(event instanceof CustomEvent)) return
		if (event.detail === 'back') rises()
		else rest(event.detail === 'server' ? 'ours' : 'line')
	})
	cover.addEventListener('pointerdown', () => {
		if (is('over') || Option.isNone(state.current.wait)) return
		sitting.looksUp()
		// In play the line comes back by itself, and a full world gives its place to whoever stays.
		if (is('opening') && !Option.contains(state.current.wait, 'full')) dispatchEvent(new Event('again'))
	})

	function ends(reason: string) {
		if (is('over')) return
		grace(Effect.void)
		// A browser that has played once can.
		if (is('opening') && Option.isSome(String.match(reason, GPU_RE))) {
			sits('over', 'none')
			return
		}
		state.current = {phase: 'over', wait: Option.none()}
		document.body.classList.add('failed')
	}

	return {
		ends,
		fault(reason: string) {
			if (is('opening')) ends(reason)
		},
		finish: Effect.gen(function* () {
			if (!is('opening')) return
			rises()
			state.current = {phase: 'play', wait: Option.none()}
			// A bar the browser holds still never ends.
			yield* Effect.promise(() => score.goesTo(1).finished).pipe(
				Effect.timeout('2 seconds'),
				Effect.ignore({log: 'Debug', message: 'Opening bar animation cancelled'})
			)
			if (is('over') || Option.isSome(state.current.wait)) return
			brush.setAttribute('aria-valuenow', '100')
			cover.className = 'clear'
			if (!still) yield* Effect.sleep('300 millis')
			if (cover.className === 'clear') cover.className = 'done'
		}),
		progress(ratio: number) {
			// Stream granular progress ticks continuously while capping before the final uncover.
			const goal = Number.clamp(ratio, {maximum: 0.96, minimum: 0})
			if (!is('opening') || Option.isSome(state.current.wait) || goal - score.goal < 0.01) return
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
			if (Option.contains(state.current.wait, 'full')) rises()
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
		rests: () => Option.isSome(state.current.wait)
	} satisfies OpeningScreen
})
