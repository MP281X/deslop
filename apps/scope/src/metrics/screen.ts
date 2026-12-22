import {Array, Duration, Number, Option, Order, Predicate, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {HEADROOM, bars} from '@deslop/components/board'
import {
	Figure,
	compactCountFormat,
	countPart,
	durationFigure,
	figureText as textOf,
	STATUS
} from '@deslop/components/format'
import type {AppName} from '@deslop/runtime/shared/activity'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import type {ScopeScreen} from '#app'
import {keptNotice, paneRead, rangeOf, appOf} from '#reads'
import type {ScopeReadFailure, Search} from '#reads'

import type {MetricDetail, MetricFigure, MetricKind, MetricList, MetricSummary} from './contract.ts'

import {appTitle} from '#activity/shared.ts'
import {Message} from '#operations/screen.ts'
import type {Model} from '#operations/screen.ts'

// The units of time a sender may report in, by their OpenTelemetry names, in milliseconds.
const TIME_UNITS: Readonly<Record<string, number>> = {
	h: 3_600_000,
	min: 60_000,
	ms: 1,
	ns: 0.000001,
	s: 1000,
	us: 0.001
}

// The metric pane named by the URL, including its initial read.
export type ScopeMetric = Option.Option.Value<ScopeScreen['metric']>

function kindOf(kind: MetricKind) {
	if (kind === 'counter') return 'Counter'
	if (kind === 'gauge') return 'Gauge'
	return 'Histogram'
}

// A metric's figure in the unit it reports: a time as a duration, anything else as a compact number, its unit apart so a surface can set it dimmer.
function metricFigure(value: number, unit: string) {
	const time = TIME_UNITS[unit]
	if (Predicate.isNotUndefined(time)) return durationFigure(Duration.millis(value * time))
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

// A mark on a metric's scale: a time as a duration, anything else as the number alone, since the figures above say its unit.
export function scaleText(value: number, unit: string) {
	return Predicate.isUndefined(TIME_UNITS[unit]) ? compactCountFormat.format(value) : textOf(metricFigure(value, unit))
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
	// Its kind and, where it has several, how many label sets: `Histogram · 3 label sets`.
	readonly line: string
	readonly name: string
	readonly series: number
	readonly value: string
}

// The list's rows, the ones whose outcome failed first, then by app and name.
export function metricRows(metrics: Option.Option<MetricList>, app: Option.Option<AppName>) {
	return pipe(
		metrics,
		Option.map(Struct.get('metrics')),
		Option.getOrElse(Array.empty<MetricSummary>),
		// Narrowed to one app, only its own metrics.
		Array.filter(metric => Option.isNone(app) || Option.contains(app, metric.app)),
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
					line: Array.join([kindOf(metric.kind), ...(metric.series > 1 ? [`${metric.series} label sets`] : [])], ' · '),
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

// One figure over a metric's chart: its name, the number large and its unit beside it.
function figureOf(label: string, figure: Option.Option<MetricFigure | number>, unit: string) {
	const shown = boundedFigure(figure, unit)
	return {label, text: textOf(shown), unit: shown.unit, value: `${shown.prefix}${shown.value}`}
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

// The line under a metric's name: its app, its kind and its unit, as `Trips · Histogram · ms`.
export function metricLine(metric: {readonly app: AppName; readonly kind: MetricKind; readonly unit: string}) {
	return pipe(
		[appTitle(metric.app), kindOf(metric.kind), metric.unit === '1' ? '' : metric.unit],
		Array.filter(String.isNonEmpty),
		Array.join(' · ')
	)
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
		app: appOf(search),
		metric: Option.some(metric.name),
		operation: Option.none(),
		side: Option.none(),
		source: Option.some(metric.app),
		span: Option.none(),
		trace: Option.none()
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
			return {...query, notice: keptNotice(result), read: paneRead(result, 'this metric'), result}
		}),
		metrics: Option.getOrUndefined(AsyncResult.value(model.metrics)),
		metricsNotice: keptNotice(model.metrics),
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
