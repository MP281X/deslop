import {Array, Duration, Number, Option, pipe} from 'effect'

import {HEADROOM, bars} from '@deslop/components/board'
import {compactCountFormat, durationOf} from '@deslop/runtime/shared/format'

import type {MetricDetail, MetricKind, MetricList, MetricSummary} from './contract.ts'

export function kindOf(kind: MetricKind) {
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
	const text = query.trim().toLowerCase()
	return pipe(
		metrics,
		Option.map(current => current.metrics),
		Option.getOrElse(Array.empty<MetricSummary>),
		Array.filter(metric => text === '' || metric.name.toLowerCase().includes(text)),
		Array.map(metric => ({
			app: metric.app,
			failing: metric.failing,
			name: metric.name,
			series: metric.series,
			value: metricValue(metric.value, metric.unit)
		}))
	)
}

// The figures under a metric's chart: what its kind reports over the range.
export function metricFacts(detail: MetricDetail) {
	return [
		{label: 'Kind', value: kindOf(detail.kind)},
		...(detail.unit === '' ? [] : [{label: 'Unit', value: detail.unit}]),
		...(detail.kind === 'gauge'
			? [{label: 'Latest', value: metricValue(detail.latest, detail.unit)}]
			: [{label: 'Total', value: metricValue(detail.total, detail.unit)}]),
		...(detail.kind === 'histogram'
			? [
					{label: 'p50', value: metricValue(detail.p50, detail.unit)},
					{label: 'p95', value: metricValue(detail.p95, detail.unit)},
					{label: 'Slowest', value: metricValue(detail.max, detail.unit)}
				]
			: []),
		...(detail.count > 0 ? [{label: 'Observations', value: compactCountFormat.format(detail.count)}] : [])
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
