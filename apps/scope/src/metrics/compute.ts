import {
	Array,
	DateTime,
	Duration,
	Function,
	Number,
	Option,
	Order,
	Predicate,
	Record,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'

import {Runtime} from '@deslop/runtime/shared/activity'
import type {AppName} from '@deslop/runtime/shared/activity'
import {METRICS_INTERVAL} from '@deslop/runtime/shared/metrics'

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
import {appName, type Attributes, ServiceName} from '#telemetry/contract.ts'
import {
	condensed,
	counterSteps,
	histogram,
	histogramDeltas,
	histogramFigures,
	mergeHistograms
} from '#telemetry/metrics.ts'
import {diagnosticText, isPrivateAttribute} from '#telemetry/shared.ts'

const FAILURE_KEYS = ['outcome', 'result', 'status']
const OK_WORDS = ['accepted', 'allowed', 'ok', 'interrupted', 'success', 'true']

// A label value as a row reads it, without a credential in it; anything richer than a primitive is no value to break down.
function labelTextOf(value: unknown) {
	if (Predicate.isString(value)) return diagnosticText(value)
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

// Sixty slots, or as many as the apps report in when the range is shorter.
export function windowOf(now: number, range: number): MetricWindow {
	const slot = Number.max(range / SLOTS, Duration.toMillis(METRICS_INTERVAL))
	const cutoff = now - range
	const first = Math.floor(cutoff / slot)
	return {cutoff, first, now, slot, slots: Number.increment(Math.floor(now / slot) - first)}
}

// One series in one slot as the read query returns it: its points as columns, the oldest first, led by the one before the slot when a running total counts from it. An interval in which nothing happened is only among its readings.
export type MetricRow = {
	readonly attributes: Attributes
	readonly bounds: readonly (readonly number[])[]
	readonly buckets: readonly (readonly number[])[]
	readonly counts: readonly Option.Option<number>[]
	// Whether Gateway identified a sender of the series' definition.
	readonly identified: boolean
	readonly kind: MetricKindNumber
	// The value of its last point, that one included when nothing happened in it.
	readonly level: Option.Option<number>
	readonly maxes: readonly Option.Option<number>[]
	readonly metric: number
	readonly mins: readonly Option.Option<number>[]
	readonly monotonic: boolean
	readonly name: string
	// How many readings it has in the slot.
	readonly readings: number
	readonly resource: number
	readonly runtime: Runtime
	readonly service: ServiceName
	readonly sums: readonly Option.Option<number>[]
	readonly temporality: MetricTemporality
	// When its last point was taken.
	readonly time: DateTime.Utc
	readonly times: readonly number[]
	readonly unit: string
	readonly values: readonly Option.Option<number>[]
}

// The series number of a kind, named as the list reads it.
function kindName(kind: MetricKindNumber) {
	if (kind === 0) return 'counter' as const
	if (kind === 1) return 'gauge' as const
	return 'histogram' as const
}

function extremeOf(readings: readonly number[], pick: (readings: Array.NonEmptyReadonlyArray<number>) => number) {
	return pipe(readings, Option.liftPredicate(Array.isReadonlyArrayNonEmpty), Option.map(pick))
}

// What one series did in one slot: enough for every figure and chart, so a kept slot never reads its points again.
export function slotOf(row: MetricRow, at: number, from: number) {
	// The first point is the one before the slot, or the slot has none before it.
	const cutoff = Array.head(row.times).pipe(
		Option.filter(time => time < from),
		Option.getOrElse(() => -Infinity)
	)
	// A point stored without a value is no reading of zero, and a histogram's missing extremes and sum stay unknown.
	const numbers = Array.flatMap(row.kind === 2 ? [] : row.times, (time, index) =>
		Array.get(row.values, index).pipe(
			Option.flatten,
			Option.map(value => ({time, value})),
			Option.toArray
		)
	)
	const snapshots = Array.map(row.kind === 2 ? row.times : [], (time, index) => {
		const buckets = row.buckets[index] ?? []
		return {
			bounds: row.bounds[index] ?? [],
			buckets,
			count: Option.getOrElse(Option.flatten(Array.get(row.counts, index)), () => Number.sumAll(buckets)),
			max: Option.flatten(Array.get(row.maxes, index)),
			min: Option.flatten(Array.get(row.mins, index)),
			sum: Option.flatten(Array.get(row.sums, index)),
			time
		}
	})
	const steps = row.kind === 0 ? counterSteps(numbers, cutoff, row) : []
	const readings = Array.filter(numbers, point => point.time > cutoff)
	const values = Array.map(readings, Struct.get('value'))
	return {
		...Struct.pick(row, [
			'attributes',
			'identified',
			'kind',
			'metric',
			'monotonic',
			'name',
			'readings',
			'resource',
			'runtime',
			'service',
			'time',
			'unit'
		]),
		at,
		deltas: condensed(histogramDeltas(snapshots, cutoff, row.temporality)),
		level: Option.orElse(row.level, () => Option.map(Array.last(readings), Struct.get('value'))),
		max: extremeOf(values, Array.max(Number.Order)),
		min: extremeOf(values, Array.min(Number.Order)),
		rose: Array.some(steps, step => step.value > 0),
		total: Number.sumAll(Array.map(steps, Struct.get('value')))
	}
}

export type SeriesSlot = ReturnType<typeof slotOf>

const byTime = Order.mapInput(DateTime.Order, (slot: SeriesSlot) => slot.time)

// One series over the range, before grouping by outcome, method or any other label; `current` is the sender whose gauges are live.
function prepare(slots: Array.NonEmptyReadonlyArray<SeriesSlot>, current: number) {
	const first = slots[0]
	const distribution = histogram()
	for (const slot of slots) {
		for (const delta of slot.deltas) distribution.add(delta)
	}
	const latest = pipe(
		slots,
		Array.map(Struct.get('level')),
		Array.getSomes,
		Array.last,
		// Only the latest sender's last reading in the range is a gauge's current level.
		Option.filter(() => first.kind !== 1 || Array.lastNonEmpty(slots).resource === current)
	)
	// A failure label counts only while the range saw new failures: a counter's rise, a histogram's observations, a gauge's non-zero level.
	const active =
		first.kind === 1
			? Option.exists(latest, value => value !== 0)
			: distribution.totals.count > 0 || Array.some(slots, Struct.get('rose'))
	return {
		...Struct.pick(first, ['attributes', 'kind', 'monotonic', 'name', 'service', 'unit']),
		count: first.kind === 2 ? 0 : Number.sumAll(Array.map(slots, Struct.get('readings'))),
		distribution,
		failing: active && Array.some(FAILURE_KEYS, key => Option.contains(failureOf(first.attributes[key]), true)),
		latest,
		slots,
		total: Number.sumAll(Array.map(slots, Struct.get('total')))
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

export function seriesOf(slots: readonly SeriesSlot[]) {
	return pipe(
		slots,
		// One app's metric name means one kind: the definition an identified sender gave, else the one reported last, else the newest series.
		Array.groupBy(slot => `${appName(slot.service)}\u0000${slot.name}`),
		Record.values,
		Array.flatMap(group => {
			const preferred = Array.max(
				group,
				Order.combineAll([
					Order.mapInput(Order.Boolean, (slot: SeriesSlot) => slot.identified),
					byTime,
					Order.mapInput(Order.Number, (slot: SeriesSlot) => slot.metric)
				])
			)
			return Array.filter(group, slot => slot.kind === preferred.kind)
		}),
		Array.groupBy(slot =>
			slot.kind === 1
				? // oxlint-disable-next-line effecttsgo/schema-sync -- The group key is a tuple of three decoded strings. Array.groupBy requires a synchronous key.
					Schema.encodeSync(GaugeKey)([slot.service, slot.runtime, slot.name])
				: `${slot.metric}`
		),
		Record.values,
		Array.flatMap(group => {
			const current = Array.max(group, byTime).resource
			if (group[0].kind !== 1) return [prepare(group, current)]
			return pipe(
				group,
				// A restarted sender's gauge goes on under a new series.
				Array.sort(
					Order.combine(
						byTime,
						Order.mapInput(Order.Number, (slot: SeriesSlot) => slot.metric)
					)
				),
				Array.groupBy(slot => MetricAttributes.seriesKey(slot.attributes)),
				Record.values,
				Array.map(found => prepare(found, current))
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

// What a series adds to each slot. A gauge adds its last sample where it actually reported: its slots are in time order, so the last level in each stands.
function sharesOf(item: ReturnType<typeof prepare>) {
	if (item.kind !== 1) return Array.map(item.slots, slot => ({at: slot.at, deltas: slot.deltas, value: slot.total}))
	return pipe(
		item.slots,
		Array.flatMap(slot => Option.toArray(Option.map(slot.level, value => ({at: slot.at, deltas: slot.deltas, value})))),
		Record.fromIterableBy(share => `${share.at}`),
		Record.values
	)
}

// Each slot's total, summed gauge level or p95 over every series.
function chartOf(series: readonly ReturnType<typeof prepare>[], window: MetricWindow) {
	const slots = Array.makeBy(window.slots, () => ({distribution: histogram(), value: 0}))
	for (const share of Array.flatMap(series, sharesOf)) {
		const target = slots[share.at - window.first]
		if (Predicate.isNotUndefined(target)) {
			target.value += share.value
			for (const delta of share.deltas) target.distribution.add(delta)
		}
	}
	return Array.map(slots, (target, index) =>
		MetricPoint.make({
			at: window.first + index,
			value:
				target.distribution.totals.count > 0
					? Option.match(histogramFigures(target.distribution).p95, {
							onNone: Function.constant(0),
							onSome: Struct.get('value')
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
	const slots = kind === 1 ? Array.flatMap(series, Struct.get('slots')) : []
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
					max: extremeOf(Array.getSomes(Array.map(slots, Struct.get('max'))), Array.max(Number.Order)),
					min: extremeOf(Array.getSomes(Array.map(slots, Struct.get('min'))), Array.min(Number.Order)),
					p50: Option.none(),
					p95: Option.none(),
					total
				}
	const labelKeys = pipe(
		series,
		Array.flatMap(item => Record.keys(item.attributes)),
		Array.dedupe,
		Array.filter(key => !isPrivateAttribute(key)),
		Array.sort(Order.String)
	)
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
