import {Array, DateTime, Function, Number, Option, Order, Predicate, Record, Schema, String, Struct, pipe} from 'effect'

import {
	MetricAttributes,
	MetricDetail,
	MetricFigure,
	MetricLabel,
	MetricLabelValue,
	MetricList,
	MetricPoint,
	MetricSummary
} from './contract.ts'
import type {MetricKindNumber, MetricTemporality} from './contract.ts'

import {SLOTS} from '#activity/contract.ts'
import {appName, type AppName, type Attributes, Runtime, ServiceName} from '#telemetry/contract.ts'
import {counterSteps, histogram, histogramDeltas, histogramFigures, mergeHistograms} from '#telemetry/metrics.ts'

const FAILURE_KEYS = ['outcome', 'result', 'status']
const OK_WORDS = ['accepted', 'allowed', 'ok', 'interrupted', 'success', 'true']

// A label value as a row reads it; anything richer than a primitive is no value to break down.
function labelTextOf(value: unknown) {
	if (Predicate.isString(value)) return value
	if (Predicate.isNumber(value) || Predicate.isBoolean(value)) return `${value}`
	return ''
}

// Whether a label value names a failure: an HTTP status, as a number or text, by its class; any other word unless it names success. A number outside HTTP's range says nothing.
export function failureOf(value: unknown): Option.Option<boolean> {
	const text = String.toLowerCase(String.trim(labelTextOf(value)))
	return Option.match(
		pipe(
			text,
			String.match(/^[1-5](?:\d\d|xx)$/u),
			Option.flatMap(found => String.charAt(found[0], 0))
		),
		{
			onNone: () =>
				Predicate.isNumber(value) || String.isEmpty(text)
					? Option.none()
					: Option.some(!Array.contains(OK_WORDS, text)),
			onSome: found => Option.some(found === '4' || found === '5')
		}
	)
}

// One range as both metric reads take it: the points after `cutoff` up to `now`, charted in the slots from the one `cutoff` falls in to the current one.
export type MetricWindow = {
	readonly cutoff: number
	readonly first: number
	readonly now: number
	readonly slot: number
	readonly slots: number
}

export function windowOf(now: number, range: number): MetricWindow {
	const slot = range / SLOTS
	const cutoff = now - range
	const first = Math.floor(cutoff / slot)
	return {cutoff, first, now, slot, slots: Number.increment(Math.floor(now / slot) - first)}
}

// One stored point beside the series it belongs to, as the read query returns it.
export type MetricRow = {
	readonly attributes: Attributes
	readonly bounds: readonly number[]
	readonly buckets: readonly number[]
	readonly count: Option.Option<number>
	// Whether Gateway identified a sender of the series' definition.
	readonly identified: boolean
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

// The series number of a kind, named as the list reads it.
function kindName(kind: MetricKindNumber) {
	if (kind === 0) return 'counter' as const
	if (kind === 1) return 'gauge' as const
	return 'histogram' as const
}

// Compute changes once per series, before grouping by outcome, method or any other label.
function prepare(rows: Array.NonEmptyReadonlyArray<MetricRow>, cutoff: number, current: number) {
	const first = rows[0]
	// A point stored without a value is no reading of zero, and a histogram's missing extremes and sum stay unknown.
	const numbers = Array.flatMap(rows, row =>
		Option.toArray(Option.map(row.value, value => ({time: DateTime.toEpochMillis(row.time), value})))
	)
	const snapshots = Array.map(first.kind === 2 ? rows : [], row => ({
		...Struct.pick(row, ['bounds', 'buckets', 'max', 'min', 'sum']),
		count: Option.getOrElse(row.count, () => Number.sumAll(row.buckets)),
		time: DateTime.toEpochMillis(row.time)
	}))
	const deltas = histogramDeltas(snapshots, cutoff, first.temporality)
	const distribution = histogram()
	for (const delta of deltas) distribution.add(delta)
	const steps =
		first.kind === 0 ? counterSteps(numbers, cutoff, {monotonic: first.monotonic, temporality: first.temporality}) : []
	const samples = first.kind === 1 ? Array.filter(numbers, point => point.time > cutoff) : []
	// Only the latest sender's last reading in the range is a gauge's current level.
	const gauge =
		Array.lastNonEmpty(rows).resource === current
			? Option.map(Array.last(samples), Struct.get('value'))
			: Option.none<number>()
	const labelled = Array.some(FAILURE_KEYS, key => Option.exists(failureOf(first.attributes[key]), Function.identity))
	// A failure label counts only while the range saw new failures: a counter's rise, a histogram's observations, a gauge's non-zero level.
	const active = first.kind === 1 ? Option.exists(gauge, value => value !== 0) : Array.isReadonlyArrayNonEmpty(deltas)
	const failing = labelled && (first.kind === 0 ? Array.some(steps, step => step.value > 0) : active)
	return {
		attributes: first.attributes,
		count: first.kind === 0 ? steps.length : samples.length,
		deltas,
		distribution,
		failing,
		kind: first.kind,
		// A counter's latest value is its newest point; a histogram has none.
		latest: first.kind === 1 ? gauge : Option.map(Array.last(numbers), Struct.get('value')),
		monotonic: first.monotonic,
		name: first.name,
		samples,
		service: first.service,
		steps,
		total: Number.sumAll(Array.map(steps, Struct.get('value'))),
		unit: first.unit
	}
}

// What a set of series' latest values add up to; none when none of them has one.
function sumOfLatest(series: readonly ReturnType<typeof prepare>[]) {
	return pipe(
		Array.getSomes(Array.map(series, Struct.get('latest'))),
		Array.match({onEmpty: Option.none, onNonEmpty: Option.some}),
		Option.map(Number.sumAll)
	)
}

export type GaugeKey = typeof GaugeKey.Type
// Keep historical gauge slots, but only the latest sender contributes to the current level.
export const GaugeKey = Schema.fromJsonString(Schema.Tuple([ServiceName, Runtime, Schema.String]))

export function seriesOf(rows: readonly MetricRow[], cutoff: number) {
	return pipe(
		rows,
		// One app's metric name means one kind: the definition an identified sender gave, else the one reported last, else the newest series.
		Array.groupBy(row => `${appName(row.service)}\u0000${row.name}`),
		Record.values,
		Array.flatMap(group => {
			const preferred = Array.max(
				group,
				Order.combineAll([
					Order.mapInput(Order.Boolean, (row: MetricRow) => row.identified),
					Order.mapInput(DateTime.Order, (row: MetricRow) => row.time),
					Order.mapInput(Order.Number, (row: MetricRow) => row.metric)
				])
			)
			return Array.filter(group, row => row.kind === preferred.kind)
		}),
		Array.groupBy(row => `${row.metric}`),
		Record.values,
		Array.groupBy(group => {
			const first = group[0]
			return first.kind === 1
				? // oxlint-disable-next-line effecttsgo/schema-sync -- The group key is a tuple of three decoded strings. Array.groupBy requires a synchronous key.
					Schema.encodeSync(GaugeKey)([first.service, first.runtime, first.name])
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
				Array.groupBy(group => MetricAttributes.seriesKey(group[0].attributes)),
				Record.values,
				Array.map(group =>
					prepare(
						group.length === 1 ? group[0] : Array.sortWith(Array.flatten(group), Struct.get('time'), DateTime.Order),
						cutoff,
						current.resource
					)
				)
			)
		})
	)
}

type Figure = {readonly count: number; readonly failing: boolean; readonly value: Option.Option<MetricFigure>}

// The one figure a kind stands for: a counter's delta, a gauge's latest value or a histogram's p95, over any set of series.
function figureOf(kind: MetricKindNumber, series: readonly ReturnType<typeof prepare>[]) {
	const failing = Array.some(series, Struct.get('failing'))
	if (kind === 2) {
		const state = mergeHistograms(Array.map(series, Struct.get('distribution')))
		return {count: state.count, failing, value: state.p95} satisfies Figure
	}
	return {
		count: Number.sumAll(Array.map(series, Struct.get('count'))),
		failing,
		value:
			kind === 0
				? Option.some(MetricFigure.make({atLeast: false, value: Number.sumAll(Array.map(series, Struct.get('total')))}))
				: Option.map(sumOfLatest(series), value => MetricFigure.make({atLeast: false, value}))
	} satisfies Figure
}

// A gauge contributes its last sample in each slot where it actually reported.
function chartOf(series: readonly ReturnType<typeof prepare>[], window: MetricWindow) {
	const slots = Array.makeBy(window.slots, () => ({distribution: histogram(), value: 0}))
	for (const item of series) {
		for (const step of item.steps) {
			const target = slots[Math.floor(step.time / window.slot) - window.first]
			if (Predicate.isNotUndefined(target)) target.value += step.value
		}
		for (const delta of item.deltas) {
			const target = slots[Math.floor(delta.time / window.slot) - window.first]
			if (Predicate.isNotUndefined(target)) target.distribution.add(delta)
		}
		Array.forEach(item.samples, (sample, index) => {
			const at = Math.floor(sample.time / window.slot)
			const target = slots[at - window.first]
			const next = item.samples[Number.increment(index)]
			if (
				Predicate.isNotUndefined(target) &&
				(Predicate.isUndefined(next) || Math.floor(next.time / window.slot) !== at)
			) {
				target.value += sample.value
			}
		})
	}
	return Array.map(slots, (target, index) =>
		MetricPoint.make({
			at: window.first + index,
			value:
				target.distribution.totals.count > 0
					? Option.match(histogramFigures(target.distribution).p95, {
							onNone: Function.constant(0),
							onSome: figure => figure.value
						})
					: target.value
		})
	)
}

// The one metric row of each app and name: a counter's delta, a gauge's latest value or a histogram's p95 over the range.
export function listOf(series: readonly ReturnType<typeof prepare>[]) {
	return MetricList.make({
		metrics: Array.sort(
			pipe(
				Array.groupBy(series, item => `${appName(item.service)}\u0000${item.name}`),
				Record.values,
				Array.map(group =>
					Option.map(Array.head(group), first => {
						const figure = figureOf(first.kind, group)
						return MetricSummary.make({
							app: appName(first.service),
							failing: figure.failing,
							kind: kindName(first.kind),
							monotonic: first.monotonic,
							name: first.name,
							series: group.length,
							unit: first.unit,
							value: figure.value
						})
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
	})
}

type LabelFigure = {readonly failing: boolean; readonly figure: Option.Option<MetricFigure>}

// What a stored series says a metric is, for a range in which it reported nothing.
export type MetricDefinition = {readonly kind: MetricKindNumber; readonly monotonic: boolean; readonly unit: string}

// One metric's detail over the range: its chart, the figures its kind reports, and each label's values. A range without points keeps the stored definition, and has none when nothing defines the metric.
export function detailOf(
	series: readonly ReturnType<typeof prepare>[],
	query: {readonly app: AppName; readonly name: string},
	window: MetricWindow,
	definition: Option.Option<MetricDefinition>
) {
	const initial = series[0]
	if (Predicate.isUndefined(initial)) {
		return Option.map(definition, defined =>
			MetricDetail.make({
				app: query.app,
				count: 0,
				first: window.first,
				kind: kindName(defined.kind),
				labels: [],
				latest: Option.none(),
				max: Option.none(),
				min: Option.none(),
				monotonic: defined.monotonic,
				name: query.name,
				p50: Option.none(),
				p95: Option.none(),
				points: Array.makeBy(window.slots, index => MetricPoint.make({at: window.first + index, value: 0})),
				slot: window.slot,
				total: defined.kind === 0 ? Option.some(0) : Option.none(),
				unit: defined.unit
			})
		)
	}
	const kind = initial.kind
	const latest = sumOfLatest(series)
	const readings = pipe(
		series,
		Array.flatMap(item => Array.map(item.samples, Struct.get('value'))),
		Array.match({onEmpty: Option.none, onNonEmpty: Option.some})
	)
	const total = kind === 1 ? latest : Option.some(Number.sumAll(Array.map(series, Struct.get('total'))))
	const state = mergeHistograms(Array.map(series, Struct.get('distribution')))
	const figures =
		kind === 2
			? {
					count: state.count,
					latest: Option.none(),
					max: state.max,
					min: state.min,
					p50: state.p50,
					p95: state.p95,
					total: state.sum
				}
			: {
					count: Number.sumAll(Array.map(series, Struct.get('count'))),
					latest,
					max: Option.map(readings, Array.max(Number.Order)),
					min: Option.map(readings, Array.min(Number.Order)),
					p50: Option.none(),
					p95: Option.none(),
					total
				}
	const labelKeys = Array.sort(Array.dedupe(Array.flatMap(series, item => Record.keys(item.attributes))), Order.String)
	return Option.some(
		MetricDetail.make({
			app: query.app,
			...figures,
			first: window.first,
			kind: kindName(kind),
			// Each label's values, each with the figure of its series.
			labels: Array.map(labelKeys, key =>
				MetricLabel.make({
					key,
					values: pipe(
						Record.toEntries(Array.groupBy(series, item => labelTextOf(item.attributes[key]))),
						Array.map(entry => {
							const figure = figureOf(kind, entry[1])
							return MetricLabelValue.make({
								count: figure.count,
								failing: figure.failing,
								figure: figure.value,
								value: String.isEmpty(entry[0]) ? '—' : entry[0]
							})
						}),
						Array.sort(
							pipe(
								Order.flip(Order.Boolean),
								Order.mapInput((found: LabelFigure) => found.failing),
								// Unknown figures go last.
								Order.combine(
									Order.mapInput(Order.flip(Order.Number), (found: LabelFigure) =>
										Option.match(found.figure, {onNone: () => -Infinity, onSome: figure => figure.value})
									)
								)
							)
						)
					)
				})
			),
			monotonic: initial.monotonic,
			name: initial.name,
			points: chartOf(series, window),
			slot: window.slot,
			unit: initial.unit
		})
	)
}
