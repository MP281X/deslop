import {Array, DateTime, Function, Number, Option, Order, Predicate, Record, Schema, pipe} from 'effect'

import type {MetricDetail, MetricKindNumber, MetricList, MetricSummary, MetricTemporality} from './contract.ts'

import {SLOTS} from '#activity/contract.ts'
import {appName, type AppName, Attributes, Runtime, ServiceName} from '#telemetry/contract.ts'
import {counterSteps, histogram, histogramDeltas, histogramFigures, mergeHistograms} from '#telemetry/metrics.ts'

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
	readonly resource: number
	readonly runtime: Runtime
	readonly service: ServiceName
	readonly sum: Option.Option<number>
	readonly temporality: MetricTemporality
	readonly time: DateTime.Utc
	readonly unit: string
	readonly value: Option.Option<number>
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

// Compute changes once per series, before grouping by outcome, method or any other label.
function prepare(rows: Array.NonEmptyReadonlyArray<MetricRow>, cutoff: number, current: number) {
	const first = rows[0]
	const points = Array.map(rows, row => ({
		bounds: row.bounds,
		buckets: row.buckets,
		count: Option.getOrElse(row.count, () => Number.sumAll(row.buckets)),
		max: Option.getOrElse(row.max, Function.constant(0)),
		min: Option.getOrElse(row.min, Function.constant(0)),
		sum: Option.getOrElse(row.sum, Function.constant(0)),
		time: DateTime.toEpochMillis(row.time),
		value: Option.getOrElse(row.value, Function.constant(0))
	}))
	const deltas = first.kind === 2 ? histogramDeltas(points, cutoff, first.temporality) : []
	const distribution = histogram()
	for (const delta of deltas) distribution.add(delta)
	const steps = first.kind === 0 ? counterSteps(points, cutoff, first.temporality) : []
	const samples = first.kind === 1 ? Array.filter(points, point => point.time > cutoff) : []
	const gauge = Array.lastNonEmpty(rows).resource === current ? (samples[samples.length - 1]?.value ?? 0) : 0
	return {
		attributes: first.attributes,
		count: first.kind === 0 ? steps.length : samples.length,
		deltas,
		distribution,
		kind: first.kind,
		latest: first.kind === 1 ? gauge : Array.lastNonEmpty(points).value,
		monotonic: first.monotonic,
		name: first.name,
		samples,
		service: first.service,
		steps,
		total: Number.sumAll(Array.map(steps, step => step.value)),
		unit: first.unit
	}
}

// Keep historical gauge slots, but only the latest sender contributes to the current level.
type GaugeKey = typeof GaugeKey.Type
const GaugeKey = Schema.fromJsonString(Schema.Tuple([ServiceName, Runtime, Schema.String]))

export function seriesOf(rows: readonly MetricRow[], cutoff: number) {
	return pipe(
		rows,
		Array.groupBy(row => `${row.metric}`),
		Record.values,
		Array.groupBy(group => {
			const first = group[0]
			return first.kind === 1
				? Schema.encodeSync(GaugeKey)([first.service, first.runtime, first.name])
				: `${first.metric}`
		}),
		Record.values,
		Array.flatMap(groups => {
			const first = groups[0][0]
			if (first.kind !== 1) return [prepare(groups[0], cutoff, first.resource)]
			const current = pipe(
				groups,
				Array.map(Array.lastNonEmpty),
				Array.max(Order.mapInput(DateTime.Order, (row: MetricRow) => row.time))
			)
			return pipe(
				groups,
				Array.groupBy(group => Schema.encodeSync(Schema.fromJsonString(Attributes))(group[0].attributes)),
				Record.values,
				Array.map(group =>
					prepare(
						group.length === 1 ? group[0] : Array.sortWith(Array.flatten(group), row => row.time, DateTime.Order),
						cutoff,
						current.resource
					)
				)
			)
		})
	)
}

type Figure = {readonly count: number; readonly failing: boolean; readonly value: number}

// The one figure a kind stands for: a counter's delta, a gauge's latest value or a histogram's p95, over any set of series.
function figureOf(kind: MetricKindNumber, series: readonly ReturnType<typeof prepare>[]) {
	const failing = Array.some(series, item =>
		Array.some(FAILURE_KEYS, key =>
			pipe(
				Option.fromUndefinedOr(item.attributes[key]),
				Option.filter(Predicate.isString),
				Option.exists(value => !Array.contains(OK_VALUES, value))
			)
		)
	)
	if (kind === 2) {
		const state = mergeHistograms(Array.map(series, item => item.distribution))
		return {count: state.count, failing, value: state.p95} satisfies Figure
	}
	return {
		count: Number.sumAll(Array.map(series, item => item.count)),
		failing,
		value: Number.sumAll(Array.map(series, item => (kind === 0 ? item.total : item.latest)))
	} satisfies Figure
}

// A gauge contributes its last sample in each slot where it actually reported.
function chartOf(series: readonly ReturnType<typeof prepare>[], first: number, slot: number) {
	const slots = Array.makeBy(SLOTS, () => ({distribution: histogram(), value: 0}))
	for (const item of series) {
		for (const step of item.steps) {
			const target = slots[Math.floor(step.time / slot) - first]
			if (target !== undefined) target.value += step.value
		}
		for (const delta of item.deltas) {
			const target = slots[Math.floor(delta.time / slot) - first]
			if (target !== undefined) target.distribution.add(delta)
		}
		Array.forEach(item.samples, (sample, index) => {
			const at = Math.floor(sample.time / slot)
			const target = slots[at - first]
			const next = item.samples[index + 1]
			if (target !== undefined && (next === undefined || Math.floor(next.time / slot) !== at)) {
				target.value += sample.value
			}
		})
	}
	return Array.map(slots, (target, index) => ({
		at: first + index,
		value: target.distribution.totals.count > 0 ? histogramFigures(target.distribution).p95 : target.value
	}))
}

// The one metric row of each app and name: a counter's delta, a gauge's latest value or a histogram's p95 over the range.
export function listOf(series: readonly ReturnType<typeof prepare>[]): MetricList {
	if (Array.isReadonlyArrayEmpty(series)) return {metrics: []}
	return {
		metrics: Array.sort(
			pipe(
				Array.groupBy(series, item => `${appName(item.service)}\u0000${item.name}`),
				Record.values,
				Array.map(group =>
					Option.map(Array.head(group), first => {
						const figure = figureOf(first.kind, group)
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

// One metric's detail over the range: its chart, the figures its kind reports, and each label's values.
export function detailOf(
	series: readonly ReturnType<typeof prepare>[],
	query: {readonly app: AppName; readonly name: string},
	first: number,
	slot: number
): MetricDetail {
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
	const latest = Number.sumAll(Array.map(series, item => item.latest))
	const samples = Array.flatMap(series, item => item.samples)
	const state = mergeHistograms(Array.map(series, item => item.distribution))
	const total = kind === 1 ? latest : Number.sumAll(Array.map(series, item => item.total))
	const figures =
		kind === 2
			? {
					count: state.count,
					latest: state.max,
					max: state.max,
					min: state.min,
					p50: state.p50,
					p95: state.p95,
					total: state.sum
				}
			: {
					count: Number.sumAll(Array.map(series, item => item.count)),
					latest,
					max: Array.reduce(samples, samples[0]?.value ?? 0, (max, point) => Number.max(max, point.value)),
					min: Array.reduce(samples, samples[0]?.value ?? 0, (min, point) => Number.min(min, point.value)),
					p50: 0,
					p95: 0,
					total
				}
	const labelKeys = Array.sort(Array.dedupe(Array.flatMap(series, item => Record.keys(item.attributes))), Order.String)
	return {
		app: query.app,
		...figures,
		first,
		kind: kindName(kind),
		// Each label's values, each with the figure of its series.
		labels: Array.map(labelKeys, key => ({
			key,
			values: pipe(
				Record.toEntries(Array.groupBy(series, item => labelTextOf(item.attributes[key]))),
				Array.map(entry => {
					const figure = figureOf(kind, entry[1])
					return {
						count: figure.count,
						failing: figure.failing,
						figure: figure.value,
						value: entry[0] === '' ? '—' : entry[0]
					}
				}),
				Array.sort(
					pipe(
						Order.flip(Order.Boolean),
						Order.mapInput((found: LabelFigure) => found.failing),
						Order.combine(Order.mapInput(Order.flip(Order.Number), (found: LabelFigure) => found.figure))
					)
				)
			)
		})),
		monotonic: initial.monotonic,
		name: initial.name,
		points: chartOf(series, first, slot),
		slot,
		unit: initial.unit
	}
}
