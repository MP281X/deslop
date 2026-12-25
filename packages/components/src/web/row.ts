import './system.css'

import {Array, Function, Number, Option, String, pipe} from 'effect'

import type {Html} from 'effect/ui/html'

import type {Tone} from '#src/shared/tokens.ts'

// One step of a graph: how high it reaches, from 0 to 1, none where nothing was read, and whether it stood out.
export type StepOptions = {readonly reach: Option.Option<number>; readonly tone?: Tone | undefined}

// How something went, as a line that holds each reading until the next, in the colour around it; what stood out takes its state's. It holds still, as a card in a chat needs.
export function Graph<M>(h: Html.H<M>, steps: readonly StepOptions[]) {
	const heights = Array.map(steps, step => Option.map(step.reach, reach => Number.round(100 - 100 * reach, 1)))
	// Each starts at the height of the one before it.
	const lines = Array.map(heights, (height, at) =>
		Option.match(height, {
			onNone: Function.constant(''),
			onSome: to => {
				const from = pipe(
					Array.get(heights, Number.decrement(at)),
					Option.flatten,
					Option.getOrElse(() => to)
				)
				return `M${at} ${from}V${to}h1`
			}
		})
	)
	return h
		.el('svg')
		.attrs({
			'aria-hidden': 'true',
			class: 'ui-graph',
			preserveAspectRatio: 'none',
			viewBox: `0 0 ${Number.max(1, steps.length)} 100`
		})
		.children(
			...Array.map([undefined, 'warning', 'error'] as const, tone => {
				const line = pipe(
					lines,
					Array.filter((_, at) => steps[at]?.tone === tone),
					Array.join('')
				)
				return !String.isEmpty(line) && h.el('path').attrs({d: line, 'data-tone': tone})
			})
		)
}
