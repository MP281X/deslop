import {Array, Effect, Function, MutableRef, Option, Predicate, String, pipe} from 'effect'

import {Component, Mount} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {WatchLayout} from './layout.ts'
import {Plot, PointReadout} from './plot.ts'
import {webStyle} from './style.ts'

import {
	PERCENT,
	historyChart,
	historyPoints,
	pointReadout,
	restartPositions,
	stackedChart,
	stackedColumn,
	stackedStyles,
	tracePaths
} from '#src/shared/chart.ts'
import type {StackedOptions} from '#src/shared/chart.ts'
import type {HistoryOptions, SparklineOptions} from '#src/shared/components.ts'
import {colors, workbenchStyles} from '#src/shared/styles.ts'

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

export function History<M>(h: Html.H<M>, hue: string, options: HistoryOptions) {
	return Plot(h, {
		key: options.pointKey,
		view: measured => {
			const chart = historyChart({
				duration: options.duration,
				max: options.max,
				now: options.now,
				plot: measured.height,
				prefix: options.pointPrefix,
				readings: options.readings,
				restarts: options.restarts,
				unit: options.unit
			})
			const empty = chart.end === undefined && Array.isArrayEmpty(chart.restarts)
			const points = historyPoints(options)
			const readout = pipe(
				points,
				Array.findFirst(point => Option.contains(measured.at, point.at)),
				Option.map(point => pointReadout(point, chart.max)),
				Option.getOrUndefined
			)
			const grid = measured.watch(h.div.class('design-grid'), WatchLayout({}))
			const target = Array.match(points, {
				onEmpty: () => grid,
				onNonEmpty: samples =>
					measured.select(grid, samples).style({cursor: 'crosshair', touchAction: 'pan-y', userSelect: 'none'})
			})
			const scrub = Array.match(points, {
				onEmpty: Function.constUndefined,
				onNonEmpty: samples =>
					measured
						.scrub(h.input.key('scrub'), samples)
						.class('design-scrub')
						.attrs({
							'aria-label': `${options.title}; read a sample`,
							'aria-valuetext': Option.match(Option.fromUndefinedOr(readout), {
								onNone: Function.constant('No sample selected'),
								onSome: point => Array.join([point.time, ...point.values], ', ')
							}),
							max: String.String(samples.length - 1),
							min: '0',
							step: '1',
							type: 'range'
						})
						.value(
							pipe(
								Array.findFirstIndex(samples, sample => Option.contains(measured.at, sample.at)),
								Option.getOrElse(() => samples.length - 1),
								String.String
							)
						)
			})
			return h.figure
				.class('design-history')
				.attrs({
					'aria-label': empty ? options.empty : `${options.title}, ${options.summary}`,
					...(Array.isArrayEmpty(points) && {role: 'img'})
				})
				.style({'--hue': hue})
				.children(
					h.div
						.class('design-history-head')
						.children(
							h.figcaption.class('design-history-title').children(options.title),
							h.span.class('design-caption').children(options.summary)
						),
					empty
						? h.p.class('design-caption').children(options.empty)
						: h.div.class('design-axis').children(
								target.children(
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
										h
											.el('path')
											.attrs({class: 'design-line', d: chart.paths.line, 'vector-effect': 'non-scaling-stroke'})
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
										h.span
											.class('design-peak')
											.style({insetInlineStart: `${chart.peak.left}%`, top: `${chart.peak.top}%`}),
									chart.end !== undefined &&
										h.span
											.class('design-end')
											.style({insetInlineStart: `${chart.end.left}%`, top: `${chart.end.top}%`}),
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
									),
									readout !== undefined && PointReadout(h, readout),
									scrub
								),
								h.div
									.class('design-ruler')
									.attr('aria-hidden', 'true')
									.children(Array.map(options.ruler, label => h.span.key(label).children(label)))
							)
				)
		}
	})
}

export function Stacked<M>(h: Html.H<M>, options: StackedOptions) {
	const chart = stackedChart(options)
	const timed = options.window !== undefined
	const bar = webStyle(timed ? stackedStyles.rangeBar : stackedStyles.bar)
	const ruler = webStyle(timed ? stackedStyles.rangeRuler : stackedStyles.ruler)
	const tick = webStyle(timed ? stackedStyles.summary : stackedStyles.axis)
	const title = webStyle(timed ? workbenchStyles.overline : stackedStyles.title)
	const unit = timed ? 'sample' : 'date'
	return Plot(h, {
		key: options.pointKey,
		view: cursor => {
			const index = Array.findFirstIndex(chart.points, point => Option.contains(cursor.at, point.at))
			const selected = pipe(
				index,
				Option.flatMap(i => Array.get(chart.points, i)),
				Option.map(point => pointReadout(point, chart.max))
			)
			const card = h.figure
				.class('design-stacked')
				.attr('aria-label', options.label)
				.style(webStyle({...stackedStyles.card, ...workbenchStyles.tile}))
			const heading = h.figcaption
				.style(webStyle(stackedStyles.head))
				.children(
					h.strong.style(title).children(options.title),
					h.span.style(webStyle(stackedStyles.summary)).children(options.summary)
				)
			if (options.window !== undefined && Array.isArrayEmpty(chart.points)) {
				return card.children(heading, h.span.style(webStyle(stackedStyles.summary)).children(options.window.empty))
			}
			return card.children(
				heading,
				cursor
					.select(h.div, chart.points)
					.style({
						...webStyle(stackedStyles.plot),
						...(timed && {...webStyle(stackedStyles.rangePlot), borderTopStyle: 'solid'}),
						borderBottomStyle: 'solid',
						cursor: 'crosshair',
						touchAction: 'pan-y'
					})
					.children(
						Array.map(chart.columns, column =>
							h.div
								.key(String.String(column.point.at))
								.attr('aria-hidden', 'true')
								.style(webStyle(stackedColumn(column.point)))
								.children(
									Array.map(column.stack, segment =>
										h.span
											.key(segment.key)
											.style({
												...bar,
												backgroundColor: segment.color,
												height: `${segment.height}%`,
												...(segment.opacity !== undefined && {opacity: String.String(segment.opacity)})
											})
									)
								)
						),
						Array.flatMap(Array.fromOption(selected), point => PointReadout(h, point)),
						Array.match(chart.points, {
							onEmpty: Function.constUndefined,
							onNonEmpty: points =>
								cursor
									.scrub(h.input.key('scrub'), points)
									.class('design-scrub')
									.attrs({
										'aria-label': `${options.label}; read a ${unit}`,
										'aria-valuetext': Option.match(selected, {
											onNone: () => `No ${unit} selected`,
											onSome: point => Array.join([point.time, ...point.values], ', ')
										}),
										max: String.String(points.length - 1),
										min: '0',
										step: '1',
										type: 'range'
									})
									.value(String.String(Option.getOrElse(index, () => points.length - 1)))
						})
					),
				h.div
					.style(ruler)
					.attr('aria-hidden', 'true')
					.children(Array.map(chart.ruler, entry => h.span.key(entry.key).style(tick).children(entry.label))),
				h.div.style(webStyle(stackedStyles.legend)).children(
					Array.map(options.series, series =>
						h.span
							.key(series.id ?? series.label)
							.style(webStyle(stackedStyles.item))
							.children(
								h.span
									.attr('aria-hidden', 'true')
									.style({
										...webStyle(workbenchStyles.dot),
										backgroundColor: series.color,
										...(series.opacity !== undefined && {opacity: String.String(series.opacity)})
									}),
								h.span
									.style({
										...webStyle(stackedStyles.summary),
										overflowWrap: 'anywhere',
										...(series.focus === true && {color: colors.ink, fontWeight: '600'})
									})
									.children(series.label)
							)
					)
				)
			)
		}
	})
}
