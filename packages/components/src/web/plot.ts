import './plot.css'

import {Array, Function, Number, Option, Predicate, String, pipe} from 'effect'

import type {Html} from 'effect/ui/html'

import {Tap, chartSlider} from './mirror.ts'
import type {MirrorOptions} from './mirror.ts'

import type {Tone} from '#src/shared/tokens.ts'
import {colors} from '#src/shared/tokens.ts'

export type PlotOptions = {
	// What the chart shows, for VoiceOver, such as `RAM, last 24 h, 0.8 to 1.2 GB`.
	readonly label: string
	// One reading per slot, oldest first; a slot not read leaves a gap in the line.
	readonly points: readonly Option.Option<number>[]
	// A keyboard or pointer selection shared by the plots on this board.
	readonly scrub?:
		| {
				readonly index: number
				readonly picked: boolean
				readonly text: string
				readonly watch: NonNullable<MirrorOptions['watch']>
		  }
		| undefined
	readonly tickLabel: (value: number) => string
	// Gridlines from zero to the top of the scale, which the line and the labels share. Labels carry no unit: the heading says it once.
	readonly ticks: readonly number[]
	// Times under the start, middle and end, the last one "now".
	readonly times: readonly string[]
	// The line in its state's colour, healthy unless the reading needs attention.
	readonly tone?: Tone | undefined
}

export function plotPaths(points: PlotOptions['points'], top: number) {
	// Unbroken runs of readings over a viewBox one unit per slot wide and 100 high: a slot not read breaks the line and its fill.
	const readings = Array.map(points, (point, index) =>
		Option.map(point, value => ({index, y: 100 - (Number.clamp(value, {maximum: top, minimum: 0}) / top) * 100}))
	)
	const runs = Array.isReadonlyArrayNonEmpty(readings)
		? pipe(
				readings,
				Array.groupWith((left, right) => Option.isSome(left) === Option.isSome(right)),
				Array.map(group => Array.getSomes(group))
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
						Array.map(point => `${point.index} ${point.y.toFixed(2)}`),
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
						`M${Array.headNonEmpty(run).index} 100L${pipe(
							run,
							Array.map(point => `${point.index} ${point.y.toFixed(2)}`),
							Array.join('L')
						)}L${Array.lastNonEmpty(run).index} 100Z`
				})
			),
			Array.join('')
		),
		line,
		viewBox: `0 0 ${Number.max(1, Number.decrement(points.length))} 100`
	}
}

// One series as a line in its state's colour over a soft fill, on round gridlines labelled at the end, with time along the foot.
export function LinePlot<M>(h: Html.H<M>, options: PlotOptions) {
	const top = Number.max(1e-9, Option.getOrElse(Array.last(options.ticks), Function.constant(1)))
	const plot = plotPaths(options.points, top)
	const area = h.div.class('design-plot-area').children(
		Array.map(options.ticks, tick => h.i.key(String.String(tick)).style({'--at': String.String(tick / top)})),
		h
			.el('svg')
			.attr('class', 'design-plot-fill')
			.attrs({'aria-hidden': 'true', preserveAspectRatio: 'none', viewBox: plot.viewBox})
			.children(h.el('path').attrs({d: plot.fill})),
		h
			.el('svg')
			.attr('class', 'design-plot-line')
			.attrs({'aria-hidden': 'true', preserveAspectRatio: 'none', viewBox: plot.viewBox})
			.children(h.el('path').attrs({d: plot.line, 'vector-effect': 'non-scaling-stroke'})),
		options.scrub?.picked === true &&
			h.i
				.class('design-plot-picked')
				.style({left: `${(options.scrub.index / Number.max(1, Number.decrement(options.points.length))) * 100}%`}),
		Predicate.isNotUndefined(options.scrub) &&
			chartSlider(h, {label: options.label, slots: options.points.length}, options.scrub)
	)
	return h.figure
		.class('design-plot')
		.style({color: colors[options.tone ?? 'healthy']})
		.attrs({'aria-label': options.label, role: Predicate.isUndefined(options.scrub) ? 'img' : 'group'})
		.children(
			Predicate.isUndefined(options.scrub) ? area : options.scrub.watch(area, Tap({})),
			h.div
				.class('design-plot-ticks')
				.attr('aria-hidden', 'true')
				.children(
					Array.map(options.ticks, tick =>
						h.span
							.key(String.String(tick))
							.style({'--at': String.String(tick / top)})
							.children(options.tickLabel(tick))
					)
				),
			h.div
				.class('design-plot-times')
				.attr('aria-hidden', 'true')
				.children(Array.map(options.times, (time, index) => h.span.key(String.String(index)).children(time)))
		)
}
