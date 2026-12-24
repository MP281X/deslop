import './system.css'

import {Array, Function, Number, Option, Predicate, String, pipe} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import type {TextTone, Tone} from '#src/shared/tokens.ts'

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

export type RowOptions<M> = {
	// What stands at its end: a figure, an age, or in a state's colour what is wrong.
	readonly end?: View.Input<M>
	readonly endTone?: Tone | undefined
	readonly graph?: View.Input<M>
	readonly lead?: View.Input<M>
	readonly line?: string | undefined
	// What its line reports, such as a read that failed.
	readonly lineTone?: TextTone | undefined
	readonly note?: string | undefined
	readonly title: string
}

// The one line everything is listed in, on a page and in a card: its mark, its name with a quiet word after it and what is under it, a small graph, and its figure. It stands in any element of the class `ui-row`.
export function rowParts<M>(h: Html.H<M>, row: RowOptions<M>): readonly View.Input<M>[] {
	return [
		row.lead,
		h.span
			.class('ui-row-name')
			.children(
				h.span.children(row.title, Predicate.isNotUndefined(row.note) && h.small.children(row.note)),
				Predicate.isNotUndefined(row.line) && h.span.attr('data-tone', row.lineTone).children(row.line)
			),
		row.graph,
		Predicate.isNotUndefined(row.end) && h.span.class('ui-row-end').attr('data-tone', row.endTone).children(row.end)
	]
}
