import {Array, Duration, Function, Number, Option, Order, Predicate, String, Struct, Tuple, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {HEADROOM, bars} from '@deslop/components/board'
import {
	Figure,
	compactCountFormat,
	countPart,
	durationFigure,
	figureText as textOf,
	noneWithin,
	rangeLabel,
	STATUS
} from '@deslop/components/format'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import type {ScopeScreen} from '#app'
import {keptNotice, overviewPageOf, paneRead, rangeOf, viewOf} from '#reads'
import type {ScopeReadFailure, Search} from '#reads'

import type {MetricDetail, MetricFigure, MetricKind, MetricList, MetricSummary} from './contract.ts'

import {appTitle} from '#activity/shared.ts'
import {Message} from '#operations/screen.ts'
import type {Model} from '#operations/screen.ts'
import type {AppName} from '#telemetry/contract.ts'

// The metric pane named by the URL, including its initial read.
export type ScopeMetric = Option.Option.Value<ScopeScreen['metric']>

function kindOf(kind: MetricKind) {
	if (kind === 'counter') return 'Counter'
	if (kind === 'gauge') return 'Gauge'
	return 'Histogram'
}

// A metric's figure in the unit it reports: milliseconds as a duration, counts as a compact number, its unit apart so a surface can set it dimmer.
function metricFigure(value: number, unit: string) {
	if (unit === 'ms') return durationFigure(Duration.millis(value))
	return Figure.make({
		prefix: '',
		slot: 'none',
		unit: unit === '1' ? '' : unit,
		value: compactCountFormat.format(value)
	})
}

// A figure as far as the range bounds it: a dash when it bounds nothing, and `≥` before one only known from below.
function boundedFigure(figure: Option.Option<MetricFigure | number>, unit: string) {
	return Option.match(figure, {
		onNone: () => Figure.make({prefix: '', slot: 'none', unit: '', value: '—'}),
		onSome: found => {
			if (Predicate.isNumber(found)) return metricFigure(found, unit)
			const shown = metricFigure(found.value, unit)
			return found.atLeast ? Figure.make({prefix: '≥', slot: shown.slot, unit: shown.unit, value: shown.value}) : shown
		}
	})
}

// The figure as one line of text, its unit after a space no line breaks.
export function figureText(figure: Option.Option<MetricFigure | number>, unit: string) {
	return textOf(boundedFigure(figure, unit))
}

// A metric's row id, which the list's selection carries.
function metricRowId(metric: {readonly app: AppName; readonly name: string}) {
	return `metric:${metric.app}:${metric.name}` as const
}

export type MetricRow = {
	readonly app: MetricSummary['app']
	readonly failing: boolean
	readonly id: ReturnType<typeof metricRowId>
	readonly kind: MetricKind
	readonly name: string
	readonly series: number
	readonly value: string
}

// The list's rows, the ones whose outcome failed first, then by app and name; a search keeps those whose name matches.
export function metricRows(metrics: Option.Option<MetricList>, query: string, app: Option.Option<AppName>) {
	const text = String.toLowerCase(String.trim(query))
	return pipe(
		metrics,
		Option.map(Struct.get('metrics')),
		Option.getOrElse(Array.empty<MetricSummary>),
		// An app's view lists only its own metrics.
		Array.filter(metric => Option.isNone(app) || Option.contains(app, metric.app)),
		Array.filter(metric => String.isEmpty(text) || String.includes(String.toLowerCase(metric.name), text)),
		Array.sort(
			Order.combineAll([
				Order.mapInput(Order.flip(Order.Boolean), (metric: MetricSummary) => metric.failing),
				Order.mapInput(Order.String, (metric: MetricSummary) => metric.app),
				Order.mapInput(Order.String, (metric: MetricSummary) => metric.name)
			])
		),
		Array.map(
			metric =>
				({
					app: metric.app,
					failing: metric.failing,
					id: metricRowId(metric),
					kind: metric.kind,
					name: metric.name,
					series: metric.series,
					value: figureText(metric.value, metric.unit)
				}) satisfies MetricRow
		)
	)
}

// What a native list's selection of a metric row opens.
export function chosenMetric(id: string, metrics: Option.Option<MetricList>) {
	return pipe(
		metrics,
		Option.flatMap(current => Array.findFirst(current.metrics, metric => metricRowId(metric) === id)),
		Option.map(metric => Message.Metric({app: metric.app, name: metric.name}))
	)
}

// The list row the URL opens: its metric, an app in the sidebar, All apps overview, else its operation or trace; none on the list itself.
export function selectedRow(
	search: Search,
	options: {readonly active: Option.Option<string>; readonly opened: boolean}
) {
	if (!options.opened) return Option.none<string>()
	return pipe(
		Option.all({app: search.source, name: search.metric}),
		Option.map(metricRowId),
		// An app's operations and what they open keep its row selected in the App sidebar.
		Option.orElse(() =>
			pipe(
				search.source,
				Option.filter(() => Option.isNone(search.all) && viewOf(search) === 'operations'),
				Option.map(app => `app:${app}`)
			)
		),
		Option.orElse(() => Option.liftPredicate('overview', () => overviewPageOf(search))),
		Option.orElse(() => Option.orElseSome(options.active, Function.constant('trace')))
	)
}

// What a metric's pane says in place of its chart, the same on the web and the iPhone.
export function noSamples(range: string) {
	return noneWithin('samples', rangeLabel(range))
}

// The three headline figures at the top of a metric's detail (no textual p50).
export function metricKpis(detail: MetricDetail) {
	if (detail.kind === 'histogram') {
		return Tuple.make(
			{label: 'Typical', value: figureText(detail.p50, detail.unit)},
			{label: '95th', value: figureText(detail.p95, detail.unit)},
			{label: 'Observations', value: compactCountFormat.format(detail.count)}
		)
	}
	if (detail.kind === 'gauge') {
		return Tuple.make(
			{label: 'Latest', value: figureText(detail.latest, detail.unit)},
			{label: 'Min', value: figureText(detail.min, detail.unit)},
			{label: 'Max', value: figureText(detail.max, detail.unit)}
		)
	}
	return Tuple.make(
		{label: 'Total', value: figureText(detail.total, detail.unit)},
		{label: 'Latest', value: figureText(detail.latest, detail.unit)},
		{label: 'Samples', value: compactCountFormat.format(detail.count)}
	)
}

// One figure over a metric's chart: its name, the number large and its unit beside it.
function figureOf(label: string, figure: Option.Option<MetricFigure | number>, unit: string) {
	const shown = boundedFigure(figure, unit)
	return {label, unit: shown.unit, value: `${shown.prefix}${shown.value}`}
}

// The iPhone's figures over a metric's chart, each fact once, and the count they rest on under it: a histogram's percentiles and extremes, a gauge's latest and range, a counter's total and latest.
export function metricFigures(detail: MetricDetail) {
	if (detail.kind === 'histogram') {
		return {
			count: countPart(detail.count, 'observation', 'observations'),
			figures: [
				figureOf('Typical', detail.p50, detail.unit),
				figureOf('95th', detail.p95, detail.unit),
				figureOf('Fastest', detail.min, detail.unit),
				figureOf('Slowest', detail.max, detail.unit)
			]
		}
	}
	const count = countPart(detail.count, 'sample', 'samples')
	if (detail.kind === 'gauge') {
		return {
			count,
			figures: [
				figureOf('Latest', detail.latest, detail.unit),
				figureOf('Min', detail.min, detail.unit),
				figureOf('Max', detail.max, detail.unit)
			]
		}
	}
	return {
		count,
		figures: [figureOf('Total', detail.total, detail.unit), figureOf('Latest', detail.latest, detail.unit)]
	}
}

// The line under a metric's name: its app, its kind and its unit, as `trips · histogram · ms`.
export function metricLine(metric: {readonly app: AppName; readonly kind: MetricKind; readonly unit: string}) {
	return pipe(
		[appTitle(metric.app), metric.kind, metric.unit === '1' ? '' : metric.unit],
		Array.filter(String.isNonEmpty),
		Array.join(' · ')
	)
}

// The figures under a metric's chart: what its kind reports over the range.
export function metricFacts(detail: MetricDetail) {
	return [
		{label: 'Kind', symbol: 'info.circle' as const, value: kindOf(detail.kind)},
		...(String.isEmpty(detail.unit) ? [] : [{label: 'Unit', symbol: 'tag' as const, value: detail.unit}]),
		...(detail.kind === 'histogram'
			? [
					{label: 'Fastest', symbol: 'bolt' as const, value: figureText(detail.min, detail.unit)},
					{label: 'Slowest', symbol: 'clock' as const, value: figureText(detail.max, detail.unit)}
				]
			: [])
	]
}

// The range's points drawn as one bar per slot, every bar against the busiest.
export function chartBars(detail: MetricDetail, color: string) {
	const peak = Array.reduce(detail.points, 0, (most, point) => Number.max(most, point.value))
	const scale = Number.max(1, peak * HEADROOM)
	return {peak, up: Array.flatMap(detail.points, (point, index) => bars(index, [{color, value: point.value}], scale))}
}

// The URL a metric's row opens.
export function metricSearch(search: Search, metric: {readonly app: AppName; readonly name: string}): Search {
	return {
		...search,
		metric: Option.some(metric.name),
		operation: Option.none(),
		pane: Option.none(),
		side: Option.none(),
		source: Option.some(metric.app),
		span: Option.none(),
		trace: Option.none(),
		view: Option.some('metrics')
	}
}

// The metric the URL names, with the read taken for its own range, and the list's read; none of it when the URL names no metric.
export function metricStateOf(model: Model) {
	return {
		metric: Option.map(Option.all({app: model.route.search.source, name: model.route.search.metric}), query => {
			const result = pipe(
				model.metric,
				Option.filter(
					found => found.app === query.app && found.name === query.name && found.range === rangeOf(model.route.search)
				),
				Option.match({
					onNone: () => AsyncResult.initial<MetricDetail, ScopeReadFailure>(),
					onSome: found => found.result
				})
			)
			return {...query, notice: keptNotice(result, 'this metric'), read: paneRead(result, 'this metric'), result}
		}),
		metrics: Option.getOrUndefined(AsyncResult.value(model.metrics)),
		metricsNotice: keptNotice(model.metrics, 'metrics'),
		metricsRead: paneRead(model.metrics, 'metrics')
	}
}

// The read a subscription answers, kept only while the URL still names its metric and range.
export function metricReadOf(
	model: Model,
	message: {
		readonly app: AppName
		readonly name: string
		readonly range: TimeFrame
		readonly result: AsyncResult.AsyncResult<MetricDetail, ScopeReadFailure>
	}
) {
	if (
		!Option.contains(model.route.search.metric, message.name) ||
		!Option.contains(model.route.search.source, message.app) ||
		rangeOf(model.route.search) !== message.range
	) {
		return undefined
	}
	return {metric: Option.some({app: message.app, name: message.name, range: message.range, result: message.result})}
}

// The metrics read a subscription answers, kept only while the URL still names its range. Returning to the view keeps the list held, waiting, while its watch starts again, so its rows and position stay.
export function metricsUpdate(model: Model, range: TimeFrame, result: Model['metrics']) {
	if (range !== rangeOf(model.route.search)) return undefined
	if (AsyncResult.isInitial(result) && Option.isSome(AsyncResult.value(model.metrics))) {
		return {metrics: AsyncResult.waiting(model.metrics)}
	}
	return {metrics: result}
}

// A metric or label value that failed, named as the web and the iPhone list it.
export function failingName(name: string, options: {readonly failing: boolean}) {
	return options.failing ? `${STATUS.failed} · ${name}` : name
}
