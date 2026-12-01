import {Component, Mount, UiSchema} from '@effect/ui'
import type {Html} from '@effect/ui/html'

import {Array, Boolean, Effect, MutableRef, Option, Predicate, Schema, String, pipe} from 'effect'

import {WatchLayout} from './layout.ts'

import {PERCENT, historyChart, restartPositions, tracePaths} from '#src/shared/chart.ts'
import type {HistoryOptions, SparklineOptions} from '#src/shared/components.ts'
import type {resized} from '#src/shared/model.ts'
import {colors} from '#src/shared/styles.ts'

// Each chart's gradient gets its own id, so charts drawn together never share a fill.
const fillIds = MutableRef.make(0)

function fillHistory(path: SVGPathElement) {
	const gradient = path.ownerSVGElement?.querySelector('linearGradient')
	if (Predicate.isNullish(gradient)) return
	gradient.id = `design-fill-${MutableRef.incrementAndGet(fillIds)}`
	path.setAttribute('fill', `url(#${gradient.id})`)
}

const FillHistory = Mount.make('FillDesignHistory', {beforeCommit: true, paint: fillHistory}, (path: SVGPathElement) =>
	Effect.sync(() => {
		fillHistory(path)
		return Component.noop
	})
)

function svg<M>(h: Html.H<M>) {
	return h
		.el('svg')
		.attrs({'aria-hidden': 'true', class: 'design-trace', preserveAspectRatio: 'none', viewBox: '0 0 100 100'})
}

export function Sparkline<M>(h: Html.H<M>, options: SparklineOptions) {
	const line = tracePaths(options.readings, options.now, PERCENT, options.duration).line
	if (line === '' && options.marks === undefined) return h.span.attr('hidden', '')
	return h.span
		.class('design-spark', options.marks !== undefined && 'design-spark-marked')
		.attrs({...(options.marks !== undefined && {'aria-label': options.marks.label, role: 'img'})})
		.style({
			'--hue': Option.match(Option.fromUndefinedOr(options.hue), {
				onNone: () => colors.secondary,
				onSome: name => colors.accent[name]
			})
		})
		.children(
			svg(h).children(
				h.el('path').attrs({class: 'design-line', d: line, 'vector-effect': 'non-scaling-stroke'}),
				options.marks !== undefined &&
					Array.map(restartPositions(options.marks.restarts, options.now, options.duration), (at, index) =>
						h
							.el('path')
							.key(String.String(index))
							.attrs({class: 'design-spark-restart', d: `M${at} 0V100`, 'vector-effect': 'non-scaling-stroke'})
					)
			)
		)
}

const Plot = Component.define({
	message: UiSchema.TaggedEnum({Resized: {height: Schema.Finite, width: Schema.Finite}}),
	model: Schema.Struct({height: Schema.Finite}),
	name: 'DesignPlot'
}).make({
	init: () => ({height: 0}),
	parts: (p, model) => ({
		height: model.height,
		watch: p.part((el, mount: ReturnType<typeof WatchLayout>) => el.onMount(mount))
	}),
	update: {Resized: ($, size: ReturnType<typeof resized>) => $.evolve({height: size.height})}
})

function historyView<M>(
	h: Html.H<M>,
	hue: string,
	options: HistoryOptions,
	measured: Component.Headless.Parts<typeof Plot>
) {
	const chart = historyChart({
		duration: options.duration,
		now: options.now,
		plot: measured.height,
		readings: options.readings,
		restarts: options.restarts,
		unit: options.unit
	})
	const empty = chart.end === undefined && Array.isArrayEmpty(chart.restarts)
	return h.figure
		.class('design-history')
		.attrs({
			'aria-label': Boolean.match(empty, {
				onFalse: () => `${options.title}, ${options.summary}`,
				onTrue: () => options.empty
			}),
			role: 'img'
		})
		.style({'--hue': hue})
		.children(
			h.div
				.class('design-history-head')
				.children(
					h.figcaption.class('design-history-title').children(options.title),
					h.span.class('design-caption').children(options.summary)
				),
			Boolean.match(empty, {
				onFalse: () =>
					h.div.class('design-axis').children(
						measured.watch(h.div.class('design-grid'), WatchLayout({})).children(
							svg(h).children(
								h.el('defs').children(
									h
										.el('linearGradient')
										.attrs({x1: '0', x2: '0', y1: '0', y2: '1'})
										.children(
											h.el('stop').attrs({class: 'design-fill-top', offset: '0'}),
											h.el('stop').attrs({class: 'design-fill-bottom', offset: '1'})
										)
								),
								h.path.attr('d', chart.paths.area).onMount(FillHistory({})),
								h.el('path').attrs({class: 'design-line', d: chart.paths.line, 'vector-effect': 'non-scaling-stroke'})
							),
							Array.map(chart.levels, level =>
								h.span
									.key(`line-${level.top}`)
									.class('design-gridline')
									.attr('aria-hidden', 'true')
									.style({top: `${level.top}%`})
							),
							Array.map(chart.restarts, (at, index) =>
								h.span
									.key(String.String(index))
									.class('design-restart')
									.style({insetInlineStart: `${at}%`})
							),
							chart.peak !== undefined &&
								h.span.class('design-peak').style({insetInlineStart: `${chart.peak.left}%`, top: `${chart.peak.top}%`}),
							chart.end !== undefined &&
								h.span.class('design-end').style({insetInlineStart: `${chart.end.left}%`, top: `${chart.end.top}%`}),
							chart.end !== undefined &&
								h.span
									.class('design-end-label')
									.style({insetInlineStart: `${chart.end.left}%`, top: `${chart.end.top}%`})
									.children(chart.end.value),
							pipe(
								chart.levels,
								Array.filter(level => !level.hidden),
								Array.map(level =>
									h.span
										.key(`level-${level.top}`)
										.class('design-level')
										.style({top: `${level.top}%`})
										.children(level.label)
								)
							)
						),
						h.div
							.class('design-ruler')
							.attr('aria-hidden', 'true')
							.children(Array.map(options.ruler, label => h.span.key(label).children(label)))
					),
				onTrue: () => h.p.class('design-caption').children(options.empty)
			})
		)
}
export function History<M>(h: Html.H<M>, hue: string, options: HistoryOptions) {
	return Plot(h, {view: measured => historyView(h, hue, options, measured)})
}
