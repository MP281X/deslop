import {Array, DateTime, Function, Number, Option, Order, Predicate, Record, pipe} from 'effect'

import type {
	MetricDetail,
	MetricKindNumber,
	MetricList,
	MetricPoint,
	MetricSummary,
	MetricTemporality
} from './contract.ts'

import {SLOTS} from '#activity/contract.ts'
import {appName, type AppName, type Attributes, type ServiceName} from '#telemetry/contract.ts'
import {counterDelta, counterSteps, gaugeState, histogramDeltas, histogramState} from '#telemetry/metrics.ts'

const FAILURE_KEYS = ['outcome', 'result', 'status']
const OK_VALUES = ['accepted', 'allowed', 'ok', 'interrupted', 'success', 'true', '200', '201', '204', '2xx', '3xx']

// One stored point beside the series it belongs to, as the read query returns it.
export type MetricRow = {
	readonly attributes: Attributes
	readonly bounds: readonly number[]
	readonly buckets: readonly number[]
	readonly count: Option.Option<number>
	readonly kind: MetricKindNumber
	readonly max: Option.Option<number>
	readonly metric: number
	readonly min: Option.Option<number>
	readonly monotonic: boolean
	readonly name: string
	readonly service: ServiceName
	readonly sum: Option.Option<number>
	readonly temporality: MetricTemporality
	readonly time: DateTime.Utc
	readonly unit: string
	readonly value: Option.Option<number>
}

// A series' point as the figures read it: absent values are zero, and the time is epoch milliseconds.
export type MetricSnapshot = {
	readonly bounds: readonly number[]
	readonly buckets: readonly number[]
	readonly count: number
	readonly max: number
	readonly min: number
	readonly sum: number
	readonly time: number
	readonly value: number
}

export type MetricSeries = {
	readonly attributes: Attributes
	readonly kind: MetricKindNumber
	readonly metric: number
	readonly monotonic: boolean
	readonly name: string
	readonly points: readonly MetricSnapshot[]
	readonly service: ServiceName
	readonly temporality: MetricTemporality
	readonly unit: string
}

// A label value as a row reads it; anything richer than a primitive is no value to break down.
function labelTextOf(value: unknown) {
	if (Predicate.isString(value)) return value
	if (Predicate.isNumber(value) || Predicate.isBoolean(value)) return `${value}`
	return ''
}

// The series number of a kind, named as the list reads it.
function kindName(kind: MetricKindNumber) {
	if (kind === 0) return 'counter' as const
	if (kind === 1) return 'gauge' as const
	return 'histogram' as const
}

// One stored row group per series, its points in time order.
export function seriesOf(rows: readonly MetricRow[]) {
	return pipe(
		rows,
		Array.groupBy(row => `${row.metric}`),
		Record.values,
		Array.map(group =>
			Option.map(Array.head(group), first => ({
				attributes: first.attributes,
				kind: first.kind,
				metric: first.metric,
				monotonic: first.monotonic,
				name: first.name,
				points: Array.map(group, row => ({
					bounds: row.bounds,
					buckets: row.buckets,
					count: Option.getOrElse(row.count, Function.constant(Number.sumAll(row.buckets))),
					max: Option.getOrElse(row.max, Function.constant(0)),
					min: Option.getOrElse(row.min, Function.constant(0)),
					sum: Option.getOrElse(row.sum, Function.constant(0)),
					time: DateTime.toEpochMillis(row.time),
					value: Option.getOrElse(row.value, Function.constant(0))
				})),
				service: first.service,
				temporality: first.temporality,
				unit: first.unit
			}))
		),
		Array.getSomes
	)
}

// The points of a set of series after a moment.
function inRange(points: readonly MetricSnapshot[], cutoff: number) {
	return Array.countBy(points, point => point.time > cutoff)
}

type Figure = {readonly count: number; readonly failing: boolean; readonly value: number}

// The one figure a kind stands for: a counter's delta, a gauge's latest value or a histogram's p95, over any set of series.
function figureOf(kind: MetricKindNumber, series: readonly MetricSeries[], cutoff: number) {
	const failing = Array.some(series, item =>
		Array.some(FAILURE_KEYS, key =>
			pipe(
				Option.fromUndefinedOr(item.attributes[key]),
				Option.filter(Predicate.isString),
				Option.exists(value => !Array.contains(OK_VALUES, value))
			)
		)
	)
	const points = Array.flatMap(series, item => item.points)
	if (kind === 0) {
		return {
			count: inRange(points, cutoff),
			failing,
			value: Number.sumAll(Array.map(series, item => counterDelta(item.points, cutoff, item.temporality)))
		} satisfies Figure
	}
	if (kind === 1) {
		return {
			count: inRange(points, cutoff),
			failing,
			value: Number.sumAll(Array.map(series, item => gaugeState(item.points, cutoff).latest))
		} satisfies Figure
	}
	const state = histogramState(
		Array.flatMap(series, item => histogramDeltas(item.points, cutoff, item.temporality)),
		cutoff
	)
	return {count: state.count, failing, value: state.p95} satisfies Figure
}

// The slot an epoch time falls in, when the range holds it.
function slotOf(time: number, first: number, slot: number) {
	const index = Math.floor(time / slot) - first
	return index >= 0 && index < SLOTS ? Option.some(index) : Option.none<number>()
}

// How a kind fills its slots: a counter its deltas, a gauge the value it stood at, a histogram its observations' p95.
function chartOf(kind: MetricKindNumber, series: readonly MetricSeries[], cutoff: number, first: number, slot: number) {
	if (kind === 0) {
		const steps = Array.flatMap(series, item => counterSteps(item.points, cutoff, item.temporality))
		return Array.makeBy(SLOTS, index =>
			Number.sumAll(
				pipe(
					steps,
					Array.filter(step => Option.contains(slotOf(step.time, first, slot), index)),
					Array.map(step => step.value)
				)
			)
		)
	}
	if (kind === 1) {
		return Array.makeBy(SLOTS, index => {
			const end = (first + index + 1) * slot
			return Number.sumAll(
				Array.map(series, item =>
					pipe(
						Array.findLast(item.points, point => point.time <= end),
						Option.map(point => point.value),
						Option.getOrElse(Function.constant(0))
					)
				)
			)
		})
	}
	const deltas = Array.flatMap(series, item => histogramDeltas(item.points, cutoff, item.temporality))
	return Array.makeBy(
		SLOTS,
		index =>
			histogramState(
				Array.filter(deltas, point => Option.contains(slotOf(point.time, first, slot), index)),
				0
			).p95
	)
}

// The one metric row of each app and name: a counter's delta, a gauge's latest value or a histogram's p95 over the range.
export function listOf(series: readonly MetricSeries[], cutoff: number): MetricList {
	if (Array.isReadonlyArrayEmpty(series)) return {metrics: []}
	return {
		metrics: Array.sort(
			pipe(
				Array.groupBy(series, item => `${appName(item.service)}\u0000${item.name}`),
				Record.values,
				Array.map(group =>
					Option.map(Array.head(group), first => {
						const figure = figureOf(first.kind, group, cutoff)
						return {
							app: appName(first.service),
							failing: figure.failing,
							kind: kindName(first.kind),
							monotonic: first.monotonic,
							name: first.name,
							series: group.length,
							unit: first.unit,
							value: figure.value
						} satisfies MetricSummary
					})
				),
				Array.getSomes
			),
			pipe(
				Order.flip(Order.Boolean),
				Order.mapInput((metric: MetricSummary) => metric.failing),
				Order.combine(
					pipe(
						Order.String,
						Order.mapInput((metric: MetricSummary) => metric.app),
						Order.combine(Order.mapInput(Order.String, (metric: MetricSummary) => metric.name))
					)
				)
			)
		)
	}
}

type LabelFigure = {readonly failing: boolean; readonly figure: number}

// One label's values, each with the figure of its series.
function labelOf(key: string, series: readonly MetricSeries[], kind: MetricKindNumber, cutoff: number) {
	const values = Array.map(
		Record.toEntries(Array.groupBy(series, item => labelTextOf(item.attributes[key]))),
		entry => {
			const figure = figureOf(kind, entry[1], cutoff)
			return {
				count: figure.count,
				failing: figure.failing,
				figure: figure.value,
				value: entry[0] === '' ? '—' : entry[0]
			}
		}
	)
	if (Array.isArrayEmpty(values)) return {key, values: []}
	return {
		key,
		values: Array.sort(
			values,
			pipe(
				Order.flip(Order.Boolean),
				Order.mapInput((found: LabelFigure) => found.failing),
				Order.combine(Order.mapInput(Order.flip(Order.Number), (found: LabelFigure) => found.figure))
			)
		)
	}
}

// One metric's detail over the range: its chart, the figures its kind reports, and each label's values.
export function detailOf(
	series: readonly MetricSeries[],
	query: {readonly app: AppName; readonly name: string},
	first: number,
	slot: number
): MetricDetail {
	const cutoff = first * slot
	const initial = series[0]
	if (initial === undefined) {
		return {
			app: query.app,
			count: 0,
			first,
			kind: 'counter',
			labels: [],
			latest: 0,
			max: 0,
			min: 0,
			monotonic: true,
			name: query.name,
			p50: 0,
			p95: 0,
			points: Array.makeBy(SLOTS, index => ({at: first + index, value: 0})),
			slot,
			total: 0,
			unit: ''
		}
	}
	const kind = initial.kind
	const points = Array.flatMap(series, item => item.points)
	const histogram = histogramState(
		Array.flatMap(series, item => histogramDeltas(item.points, cutoff, item.temporality)),
		cutoff
	)
	const gauge = gaugeState(points, cutoff)
	const figures = {
		0: {
			count: inRange(points, cutoff),
			latest: Number.sumAll(
				Array.map(series, item =>
					pipe(
						Array.last(item.points),
						Option.map(point => point.value),
						Option.getOrElse(Function.constant(0))
					)
				)
			),
			max: 0,
			min: 0,
			p50: 0,
			p95: 0,
			total: Number.sumAll(Array.map(series, item => counterDelta(item.points, cutoff, item.temporality)))
		},
		1: {count: gauge.count, latest: gauge.latest, max: gauge.max, min: gauge.min, p50: 0, p95: 0, total: gauge.latest},
		2: {
			count: histogram.count,
			latest: histogram.max,
			max: histogram.max,
			min: histogram.min,
			p50: histogram.p50,
			p95: histogram.p95,
			total: histogram.sum
		}
	}[kind]
	const chartPoints: readonly MetricPoint[] = pipe(chartOf(kind, series, cutoff, first, slot), chart =>
		Array.makeBy(SLOTS, index => ({at: first + index, value: chart[index] ?? 0}))
	)
	const labelKeys = Array.sort(Array.dedupe(Array.flatMap(series, item => Record.keys(item.attributes))), Order.String)
	return {
		app: query.app,
		...figures,
		first,
		kind: kindName(kind),
		labels: Array.map(labelKeys, key => labelOf(key, series, kind, cutoff)),
		monotonic: initial.monotonic,
		name: initial.name,
		points: chartPoints,
		slot,
		unit: initial.unit
	}
}
