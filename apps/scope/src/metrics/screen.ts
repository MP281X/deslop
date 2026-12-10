import {Array, Duration, Number, Option, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {HEADROOM, bars} from '@deslop/components/board'
import {compactCountFormat, durationOf} from '@deslop/runtime/shared/format'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import type {ScopeScreen} from '#app'
import {rangeOf} from '#reads'
import type {ScopeReadFailure, Search} from '#reads'

import type {MetricDetail, MetricKind, MetricList, MetricSummary} from './contract.ts'

import {listReadOf} from '#operations/screen.ts'
import type {Model} from '#operations/screen.ts'
import type {AppName} from '#telemetry/contract.ts'

// The metric detail a screen draws, or none while the URL names no metric or its read hasn't answered.
export type ScopeMetric = Option.Option.Value<ScopeScreen['metric']>

function kindOf(kind: MetricKind) {
	if (kind === 'counter') return 'Counter'
	if (kind === 'gauge') return 'Gauge'
	return 'Histogram'
}

// A metric's figure in the unit it reports: milliseconds as a duration, counts as a compact number.
export function metricValue(value: number, unit: string) {
	if (unit === 'ms') return durationOf(Duration.millis(value))
	const formatted = compactCountFormat.format(value)
	return unit === '' || unit === '1' ? formatted : `${formatted} ${unit}`
}

export type MetricRow = {
	readonly app: MetricSummary['app']
	readonly failing: boolean
	readonly name: string
	readonly series: number
	readonly value: string
}

// The list's rows, the ones whose outcome failed first, then by app and name; a search keeps those whose name matches.
export function metricRows(metrics: Option.Option<MetricList>, query: string) {
	const text = String.toLowerCase(String.trim(query))
	return pipe(
		metrics,
		Option.map(current => current.metrics),
		Option.getOrElse(Array.empty<MetricSummary>),
		Array.filter(metric => text === '' || String.includes(String.toLowerCase(metric.name), text)),
		Array.map(
			metric =>
				({
					app: metric.app,
					failing: metric.failing,
					name: metric.name,
					series: metric.series,
					value: metricValue(metric.value, metric.unit)
				}) satisfies MetricRow
		)
	)
}

// The headline figure beside the chart: latest for gauges, p95 for histograms, total delta for counters.
export function metricHeadline(detail: MetricDetail) {
	if (detail.kind === 'gauge') return metricValue(detail.latest, detail.unit)
	if (detail.kind === 'histogram') return metricValue(detail.p95, detail.unit)
	return metricValue(detail.total, detail.unit)
}

// The three headline figures at the top of a metric's detail, matching Operations' KPI strip.
export function metricKpis(detail: MetricDetail) {
	if (detail.kind === 'histogram') {
		return [
			{label: 'p50', value: metricValue(detail.p50, detail.unit)},
			{label: 'p95', value: metricValue(detail.p95, detail.unit)},
			{label: 'Observations', value: compactCountFormat.format(detail.count)}
		] as const
	}
	if (detail.kind === 'gauge') {
		return [
			{label: 'Latest', value: metricValue(detail.latest, detail.unit)},
			{label: 'Min', value: metricValue(detail.min, detail.unit)},
			{label: 'Max', value: metricValue(detail.max, detail.unit)}
		] as const
	}
	return [
		{label: 'Total', value: metricValue(detail.total, detail.unit)},
		{label: 'Latest', value: metricValue(detail.latest, detail.unit)},
		{label: 'Samples', value: compactCountFormat.format(detail.count)}
	] as const
}

// The figures under a metric's chart: what its kind reports over the range.
export function metricFacts(detail: MetricDetail) {
	return [
		{label: 'Kind', value: kindOf(detail.kind)},
		...(detail.unit === '' ? [] : [{label: 'Unit', value: detail.unit}]),
		...(detail.kind === 'histogram'
			? [
					{label: 'Fastest', value: metricValue(detail.min, detail.unit)},
					{label: 'Slowest', value: metricValue(detail.max, detail.unit)}
				]
			: [])
	]
}

// The range's points drawn as one bar per slot, every bar against the busiest.
export function chartBars(detail: MetricDetail, color: string) {
	const peak = Array.reduce(detail.points, 0, (most, point) => Number.max(most, point.value))
	const scale = Number.max(1, peak * HEADROOM)
	return {
		peak,
		up: Array.flatMap(detail.points, (point, index) =>
			bars(index, [{color, value: point.value}], scale, point.value / Number.max(1, peak))
		)
	}
}

// The URL a metric's row opens.
export function metricSearch(search: Search, metric: {readonly app: AppName; readonly name: string}): Search {
	return {
		...search,
		all: Option.none(),
		metric: Option.some(metric.name),
		operation: Option.none(),
		pane: Option.none(),
		side: Option.none(),
		source: Option.some(metric.app),
		span: Option.none(),
		trace: Option.none()
	}
}

// The metric the URL names, with the read taken for its own range, and the list's read; none of it when the URL names no metric.
export function metricStateOf(model: Model) {
	return {
		metric: pipe(
			Option.all({app: model.route.search.source, name: model.route.search.metric}),
			Option.flatMap(query =>
				Option.filter(
					model.metric,
					found => found.app === query.app && found.name === query.name && found.range === rangeOf(model.route.search)
				)
			),
			Option.map(found => ({app: found.app, name: found.name, result: found.result}))
		),
		metrics: Option.getOrUndefined(AsyncResult.value(model.metrics)),
		metricsRead: listReadOf(model.metrics)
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

// The metrics read a subscription answers, kept only while the URL still names its range.
export function metricsUpdate(model: Model, range: TimeFrame, result: Model['metrics']) {
	return range === rangeOf(model.route.search) ? {metrics: result} : undefined
}
