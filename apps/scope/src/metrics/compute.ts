import {Array, DateTime, Duration, Function, Number, Option, Order, Predicate, Record, pipe} from 'effect'

import type {MetricDetail, MetricLabel, MetricLabelValue, MetricList, MetricPoint, MetricSummary} from './contract.ts'

import {SLOTS} from '#activity/contract.ts'
import type {Attributes, ServiceName} from '#telemetry/contract.ts'
import {appName} from '#telemetry/contract.ts'
import {counterDelta, gaugeState, histogramState} from '#telemetry/metrics.ts'

// One stored point beside the series it belongs to, as the read query returns it.
export type MetricRow = {
	readonly attributes: Attributes
	readonly bounds: readonly number[]
	readonly buckets: readonly number[]
	readonly count: Option.Option<number>
	readonly kind: number
	readonly max: Option.Option<number>
	readonly metric: number
	readonly min: Option.Option<number>
	readonly monotonic: boolean
	readonly name: string
	readonly service: ServiceName
	readonly sum: Option.Option<number>
	readonly time: DateTime.Utc
	readonly unit: string
	readonly value: Option.Option<number>
}

export type MetricSeries = {
	readonly attributes: Attributes
	readonly histograms: readonly {
		readonly bounds: readonly number[]
		readonly buckets: readonly number[]
		readonly count: number
		readonly max: number
		readonly min: number
		readonly sum: number
		readonly time: number
	}[]
	readonly id: number
	readonly numbers: readonly {readonly time: number; readonly value: number}[]
}

// The app a row's sender belongs to, and the kind it reports as.
function kindName(kind: number) {
	if (kind === 0) return 'counter' as const
	if (kind === 1) return 'gauge' as const
	return 'histogram' as const
}

function histogramSnapshot(row: MetricRow) {
	return {
		bounds: row.bounds,
		buckets: row.buckets,
		count: Option.getOrElse(row.count, () => Number.sumAll(row.buckets)),
		max: Option.getOrElse(row.max, Function.constant(0)),
		min: Option.getOrElse(row.min, Function.constant(0)),
		sum: Option.getOrElse(row.sum, Function.constant(0)),
		time: DateTime.toEpochMillis(row.time)
	}
}

function seriesOfRows(rows: readonly MetricRow[]): MetricSeries {
	const first = Array.headNonEmpty(rows)
	return {
		attributes: first.attributes,
		histograms: first.kind === 2 ? Array.map(rows, histogramSnapshot) : [],
		id: first.metric,
		numbers:
			first.kind === 2
				? []
				: Array.map(rows, row => ({
						time: DateTime.toEpochMillis(row.time),
						value: Option.getOrElse(row.value, Function.constant(0))
					}))
	}
}

export function seriesOf(rows: readonly MetricRow[]) {
	return pipe(
		rows,
		Array.groupBy(row => `${row.metric}`),
		Record.values,
		Array.map(seriesOfRows)
	)
}

// A label set says a call failed when its outcome, status or result names anything but a success.
const SUCCESS = ['accepted', 'allowed', 'ok', 'success', 'true', '200', '201', '204']

export function failingOf(attributes: Attributes) {
	return Array.some(['outcome', 'result', 'status'], key =>
		pipe(
			attributes[key],
			Option.fromUndefinedOr,
			Option.filter(value => Predicate.isString(value)),
			Option.exists(value => !Array.contains(SUCCESS, value))
		)
	)
}

function inRange(numbers: readonly {readonly time: number}[], cutoff: number) {
	return Array.countBy(numbers, point => point.time > cutoff)
}

type Figure = {readonly count: number; readonly failing: boolean; readonly value: number}

// The one figure a kind stands for: a counter's delta, a gauge's latest value or a histogram's p95, over any set of series.
export function figureOf(kind: number, series: readonly MetricSeries[], cutoff: number): Figure {
	const failing = Array.some(series, item => failingOf(item.attributes))
	if (kind === 0) {
		return {
			count: inRange(
				Array.flatMap(series, item => item.numbers),
				cutoff
			),
			failing,
			value: Number.sumAll(Array.map(series, item => counterDelta(item.numbers, cutoff)))
		}
	}
	if (kind === 1) {
		return {
			count: inRange(
				Array.flatMap(series, item => item.numbers),
				cutoff
			),
			failing,
			value: Number.sumAll(Array.map(series, item => gaugeState(item.numbers, cutoff).latest))
		}
	}
	const state = histogramState(
		Array.flatMap(series, item => item.histograms),
		cutoff
	)
	return {count: state.count, failing, value: state.p95}
}

function slotIndex(time: number, first: number, slot: number) {
	return Math.floor(time / slot) - first
}

function inSlots(time: number, first: number, slot: number) {
	const index = slotIndex(time, first, slot)
	return index >= 0 && index < SLOTS ? Option.some(index) : Option.none<number>()
}

// Each slot's total of the entries that fall in it.
function totalsBySlot(
	entries: readonly {readonly time: number; readonly value: number}[],
	first: number,
	slot: number
) {
	return Array.makeBy(SLOTS, index =>
		Number.sumAll(
			pipe(
				entries,
				Array.filter(entry => Option.contains(inSlots(entry.time, first, slot), index)),
				Array.map(entry => entry.value)
			)
		)
	)
}

// How a kind fills its slots: a counter its deltas, a gauge the value it stood at, a histogram its observations.
export function chartOf(
	kind: number,
	series: readonly MetricSeries[],
	cutoff: number,
	first: number,
	slot: number
): readonly number[] {
	if (kind === 0) {
		return totalsBySlot(
			Array.flatMap(series, item =>
				pipe(
					Array.mapAccum(item.numbers, 0, (previous, point) => {
						if (point.time <= cutoff) return [point.value, Option.none<{time: number; value: number}>()] as const
						const value = point.value >= previous ? point.value - previous : point.value
						return [point.value, Option.some({time: point.time, value})] as const
					}),
					([, entries]) => Array.getSomes(entries)
				)
			),
			first,
			slot
		)
	}
	if (kind === 1) {
		return Array.makeBy(SLOTS, index => {
			const end = (first + index + 1) * slot
			return Number.sumAll(
				Array.map(series, item =>
					pipe(
						Array.findLast(item.numbers, point => point.time <= cutoff || point.time < end),
						Option.map(point => point.value),
						Option.getOrElse(Function.constant(0))
					)
				)
			)
		})
	}
	const observations = Array.flatMap(series, item =>
		Array.filterMap(item.histograms, snapshot =>
			Option.map(inSlots(snapshot.time, first, slot), index => ({time: index, value: snapshot.count}))
		)
	)
	// The index already names its slot; every observation lands in the slot it was mapped to.
	return Array.makeBy(SLOTS, index =>
		Number.sumAll(
			pipe(
				observations,
				Array.filter(entry => entry.time === index),
				Array.map(entry => entry.value)
			)
		)
	)
}

export function listOf(rows: readonly MetricRow[], cutoff: number): MetricList {
	const groups = Array.groupBy(rows, row => `${appName(row.service)}\u0000${row.name}`)
	const metrics = Array.map(Record.values(groups), group => {
		const first = Array.headNonEmpty(group)
		const series = seriesOf(group)
		const figure = figureOf(first.kind, series, cutoff)
		return {
			app: appName(first.service),
			failing: figure.failing,
			kind: kindName(first.kind),
			monotonic: first.monotonic,
			name: first.name,
			series: series.length,
			unit: first.unit,
			value: figure.value
		} satisfies MetricSummary
	})
	return {
		metrics: Array.sort(
			metrics,
			pipe(
				Order.flip(Order.Boolean),
				Order.mapInput((metric: MetricSummary) => metric.failing),
				Order.combine(
					pipe(
						Order.String,
						Order.mapInput(metric => metric.app),
						Order.combine(Order.mapInput(Order.String, metric => metric.name))
					)
				)
			)
		)
	}
}

function labelValueOf(value: string, figure: Figure): MetricLabelValue {
	return {count: figure.count, failing: figure.failing, figure: figure.value, value: value === '' ? '—' : value}
}

function labelOf(key: string, series: readonly MetricSeries[], kind: number, cutoff: number): MetricLabel {
	const groups = Array.groupBy(series, item => {
		const value = item.attributes[key]
		return value === undefined ? '' : `${value}`
	})
	const values = Array.map(Record.toEntries(groups), entry => labelValueOf(entry[0], figureOf(kind, entry[1], cutoff)))
	return {
		key,
		values: Array.sort(
			values,
			pipe(
				Order.flip(Order.Boolean),
				Order.mapInput(found => found.failing),
				Order.combine(Order.mapInput(Order.flip(Order.Number), found => found.figure))
			)
		)
	}
}

// The newest cumulative value of each series, added.
function latestOf(series: readonly MetricSeries[]) {
	return Number.sumAll(
		Array.map(series, item =>
			pipe(
				Array.last(item.numbers),
				Option.map(point => point.value),
				Option.getOrElse(Function.constant(0))
			)
		)
	)
}

function emptyDetail(app: MetricDetail['app'], name: string, first: number, slot: number): MetricDetail {
	return {
		app,
		count: 0,
		first,
		kind: 'counter',
		labels: [],
		latest: 0,
		max: 0,
		min: 0,
		monotonic: true,
		name,
		p50: 0,
		p95: 0,
		points: Array.makeBy(SLOTS, index => ({at: first + index, value: 0})),
		slot,
		total: 0,
		unit: ''
	}
}

export function detailOf(
	rows: readonly MetricRow[],
	query: {readonly app: MetricDetail['app']; readonly name: string},
	now: DateTime.Utc,
	fallbackFirst: number,
	fallbackSlot: number
): MetricDetail {
	const first = Array.head(rows)
	if (Option.isNone(first)) return emptyDetail(query.app, query.name, fallbackFirst, fallbackSlot)
	const slot = fallbackSlot
	const firstSlot = fallbackFirst
	const cutoff = DateTime.toEpochMillis(DateTime.subtractDuration(now, Duration.millis(fallbackSlot * SLOTS)))
	const series = seriesOf(rows)
	const kind = first.value.kind
	const numbers = Array.flatMap(series, item => item.numbers)
	const histogram = histogramState(
		Array.flatMap(series, item => item.histograms),
		cutoff
	)
	const gauge = {
		latest: latestOf(Array.filter(series, item => Array.isReadonlyArrayNonEmpty(item.numbers))),
		max: pipe(
			numbers,
			Array.filter(point => point.time > cutoff),
			Array.match({
				onEmpty: Function.constant(0),
				onNonEmpty: values => Number.maxAll(Array.map(values, point => point.value))
			})
		),
		min: pipe(
			numbers,
			Array.filter(point => point.time > cutoff),
			Array.match({
				onEmpty: Function.constant(0),
				onNonEmpty: values => Number.minAll(Array.map(values, point => point.value))
			})
		)
	}
	const labelKeys = Array.sort(Array.dedupe(Array.flatMap(series, item => Record.keys(item.attributes))), Order.String)
	const chart = chartOf(kind, series, cutoff, firstSlot, slot)
	const points: readonly MetricPoint[] = pipe(
		SLOTS,
		Array.makeBy(index => index),
		Array.map(index => ({at: firstSlot + index, value: chart[index] ?? 0}))
	)
	const isHistogram = kind === 2
	const isGauge = kind === 1
	const total = isHistogram
		? histogram.sum
		: isGauge
			? gauge.latest
			: Number.sumAll(Array.map(series, item => counterDelta(item.numbers, cutoff)))
	const latest = isGauge ? gauge.latest : isHistogram ? histogram.max : latestOf(series)
	return {
		app: query.app,
		count: isHistogram ? histogram.count : inRange(numbers, cutoff),
		first: firstSlot,
		kind: kindName(kind),
		labels: Array.map(labelKeys, key => labelOf(key, series, kind, cutoff)),
		latest,
		max: isHistogram ? histogram.max : isGauge ? gauge.max : 0,
		min: isHistogram ? histogram.min : isGauge ? gauge.min : 0,
		monotonic: first.value.monotonic,
		name: first.value.name,
		p50: isHistogram ? histogram.p50 : 0,
		p95: isHistogram ? histogram.p95 : 0,
		points,
		slot,
		total,
		unit: first.value.unit
	}
}
