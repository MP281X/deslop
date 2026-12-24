import './system.css'

import {Array, Function, Match, Number, Option, String, pipe} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

// Unbroken runs of readings over a viewBox one unit per slot wide and 100 high: a slot not read breaks the line and its fill, and the first and the last reading reach the plot's own ends, half a slot past their middles.
function plotPaths(points: readonly Option.Option<number>[], top: number) {
	const readings = Array.map(points, (point, index) =>
		Option.map(point, value => ({
			at: index,
			y: (100 - (Number.clamp(value, {maximum: top, minimum: 0}) / top) * 100).toFixed(2)
		}))
	)
	const runs = Array.isReadonlyArrayNonEmpty(readings)
		? pipe(
				readings,
				Array.groupWith((next, first) => Option.isSome(next) === Option.isSome(first)),
				Array.map(group => Array.getSomes(group)),
				Array.map(run => [
					...pipe(
						run,
						Array.takeWhile(point => point.at === 0),
						Array.map(point => ({at: -0.5, y: point.y}))
					),
					...run,
					...pipe(
						run,
						Array.filter(point => point.at === Number.decrement(points.length)),
						Array.map(point => ({at: point.at + 0.5, y: point.y}))
					)
				])
			)
		: []
	const line = pipe(
		runs,
		Array.map(
			Array.match({
				onEmpty: Function.constant(''),
				onNonEmpty: run =>
					`M${pipe(
						run,
						Array.map(point => `${point.at} ${point.y}`),
						Array.join('L')
					)}${run.length === 1 ? 'h0' : ''}`
			})
		),
		Array.join('')
	)
	return {
		fill: pipe(
			runs,
			Array.map(
				Array.match({
					onEmpty: Function.constant(''),
					onNonEmpty: run =>
						`M${Array.headNonEmpty(run).at} 100L${pipe(
							run,
							Array.map(point => `${point.at} ${point.y}`),
							Array.join('L')
						)}L${Array.lastNonEmpty(run).at} 100Z`
				})
			),
			Array.join('')
		),
		line
	}
}

export type PlotTick = {readonly label: string; readonly x: number}

// A reading over a span on one round scale, such as an app's CPU over a day, with three gridlines and the time under them.
export function Plot<M>(
	h: Html.H<M>,
	options: {
		readonly format: (value: number) => string
		readonly label: string
		readonly points: readonly Option.Option<number>[]
		readonly ticks: readonly PlotTick[]
		readonly top: number
	}
) {
	const top = Number.max(options.top, 1e-9)
	const lines = [0, top / 2, top]
	const paths = plotPaths(options.points, top)
	return h.div
		.class('ui-plot')
		.attr('data-wide', Array.some(lines, line => String.length(options.format(line)) > 6) ? '' : undefined)
		.children(
			h.div
				.class('ui-plot-lines')
				.attrs({'aria-label': options.label, role: 'img'})
				.children(
					h.div
						.class('ui-plot-grid')
						.attr('aria-hidden', 'true')
						.children(
							Array.map(lines, value =>
								h.span
									.key(String.String(value))
									.style({'--at': String.String(value / top)})
									.children(h.span.children(options.format(value)))
							)
						),
					h
						.el('svg')
						.attrs({'aria-hidden': 'true', preserveAspectRatio: 'none', viewBox: `-0.5 0 ${options.points.length} 100`})
						.children(
							h.el('path').attrs({d: paths.fill, 'data-area': ''}),
							h.el('path').attrs({d: paths.line, 'data-line': ''})
						)
				),
			// The first and the last label stand inside the plot.
			h.div
				.class('ui-plot-ticks')
				.attr('aria-hidden', 'true')
				.children(
					Array.map(options.ticks, tick =>
						h.span
							.key(String.String(tick.x))
							.style({'--at': String.String((tick.x + 0.5) / options.points.length)})
							.attr(
								'data-edge',
								pipe(
									Match.value(tick.x),
									Match.when(0, Function.constant('start')),
									Match.when(Number.decrement(options.points.length), Function.constant('end')),
									Match.orElse(Function.constUndefined)
								)
							)
							.children(tick.label)
					)
				)
		)
}

export type WaterfallRowOptions = {
	readonly depth: number
	// Where the bar starts and how much of the scale it takes, each 0–1.
	readonly left: number
	readonly name: string
	readonly root: boolean
	readonly state?: string | undefined
	readonly value: string
	readonly width: number
}

// A waterfall: the scale's line, then a row per span, each opening what it holds beneath it.
export const Waterfall = {
	// One span that opens what it holds in place, under its row, with no script, such as in an MCP view; `open` starts it opened, such as a failed span.
	Fold: <M>(
		h: Html.H<M>,
		options: WaterfallRowOptions & {readonly key: string; readonly label: string; readonly open?: boolean | undefined},
		more: View.Input<M>
	) =>
		h.details
			.key(options.key)
			.class('ui-waterfall-fold')
			.attr('open', options.open === true ? '' : undefined)
			.children(
				h.summary
					.class('ui-waterfall-row')
					.style({'--depth': `${options.depth}`})
					.attrs({'aria-label': options.label, 'data-root': options.root ? '' : undefined, 'data-state': options.state})
					.children(
						h.span.children(options.name),
						h.span
							.class('ui-waterfall-track')
							.attr('aria-hidden', 'true')
							.children(h.i.style({'--left': `${options.left * 100}%`, '--width': `${options.width * 100}%`})),
						h.span.children(options.value)
					),
				h.div
					.class('ui-waterfall-more')
					.style({'--depth': `${options.depth}`})
					.children(more)
			),
	// The rows of one trace.
	Root: <M>(h: Html.H<M>) => h.div.class('ui-waterfall').attrs({'aria-label': 'Spans', role: 'group'})
}
