import type {Duration} from 'effect'
import {Array, DateTime, Function, Number, Option, Record, Schema, pipe} from 'effect'

import type {ExportedMetric, MetricDataPoint, MetricsRequest} from './contract.ts'
import {attributesOf, instantOf, readRecords, senderOf, shifted, skewOf} from './otlp.ts'

import type {MetricKind, MetricTemporality} from '#metrics/contract.ts'
import {Attributes} from '#telemetry/contract.ts'

// One point of a metric series, read from OTLP once on arrival; a figure its kind does not report is absent.
export type ParsedMetricPoint = {
	readonly bounds: readonly number[]
	readonly buckets: readonly number[]
	readonly count: Option.Option<number>
	readonly max: Option.Option<number>
	readonly min: Option.Option<number>
	readonly start: Option.Option<number>
	readonly sum: Option.Option<number>
	readonly time: number
	readonly value: Option.Option<number>
}

export type ParsedMetric = {
	readonly attributes: Attributes
	readonly description: string
	readonly kind: MetricKind
	readonly monotonic: boolean
	readonly name: string
	readonly points: readonly ParsedMetricPoint[]
	readonly sender: ReturnType<typeof senderOf>
	readonly temporality: MetricTemporality
	readonly unit: string
}

// The stored shape of a point, where an absent figure is JSON's null.
type ParsedMetricPointEncoded = {
	readonly bounds: readonly number[]
	readonly buckets: readonly number[]
	readonly count: number | null
	readonly max: number | null
	readonly min: number | null
	readonly start: number | null
	readonly sum: number | null
	readonly time: number
	readonly value: number | null
}

type MetricGroup = {
	readonly malformed: number
	readonly records: readonly ExportedMetric[]
	readonly sender: ReturnType<typeof senderOf>
	readonly skew: Duration.Duration
}

// A metric's own data points, whichever of the three shapes carries them.
function dataPointsOf(metric: ExportedMetric) {
	return Option.firstSomeOf([
		Option.flatMap(metric.sum, shape => shape.dataPoints),
		Option.flatMap(metric.gauge, shape => shape.dataPoints),
		Option.flatMap(metric.histogram, shape => shape.dataPoints)
	])
}

// The series number of a kind, as the stored rows keep it.
function kindNumber(kind: MetricKind) {
	if (kind === 'counter') return 0
	if (kind === 'gauge') return 1
	return 2
}

// What a metric's own data points carry differs by kind: a sum or gauge reports a cumulative value, a histogram its buckets.
function parsedPointOf(point: MetricDataPoint, skew: Duration.Duration, options: {readonly histogram: boolean}) {
	const start = Option.map(point.startTimeUnixNano, begun => DateTime.toEpochMillis(instantOf(shifted(begun, skew))))
	if (options.histogram) {
		return Option.map(point.timeUnixNano, time => ({
			bounds: Option.getOrElse(point.explicitBounds, Function.constant(Array.empty<number>())),
			buckets: Option.getOrElse(point.bucketCounts, Function.constant(Array.empty<number>())),
			count: Option.orElse(point.count, Function.constant(Option.map(point.bucketCounts, Number.sumAll))),
			max: point.max,
			min: point.min,
			start,
			sum: point.sum,
			time: DateTime.toEpochMillis(instantOf(shifted(time, skew))),
			value: Option.none<number>()
		}))
	}
	return Option.map(point.timeUnixNano, time => ({
		bounds: Array.empty<number>(),
		buckets: Array.empty<number>(),
		count: Option.none<number>(),
		max: Option.none<number>(),
		min: Option.none<number>(),
		start,
		sum: Option.none<number>(),
		time: DateTime.toEpochMillis(instantOf(shifted(time, skew))),
		value: Option.orElse(point.asDouble, Function.constant(point.asInt))
	}))
}

// One metric's series: its data points grouped by label set, since a series is its sender, name and one set of labels.
function parsedOf(metric: ExportedMetric, group: MetricGroup) {
	const dataPoints = dataPointsOf(metric)
	if (Option.isNone(dataPoints)) return []
	const kind = Option.match(metric.sum, {
		onNone: () =>
			Option.match(metric.gauge, {
				onNone: Function.constant('histogram' as const),
				onSome: Function.constant('gauge' as const)
			}),
		onSome: Function.constant('counter' as const)
	})
	const temporality: MetricTemporality = Option.contains(
		Option.firstSomeOf([
			Option.flatMap(metric.sum, sum => sum.aggregationTemporality),
			Option.flatMap(metric.histogram, histogram => histogram.aggregationTemporality)
		]),
		1
	)
		? 1
		: 2
	return Array.flatMap(
		pipe(
			dataPoints,
			Option.getOrElse(Array.empty),
			Array.getSomes,
			Array.groupBy(point =>
				Schema.encodeSync(Schema.fromJsonString(Attributes))(
					attributesOf(Option.getOrElse(point.attributes, Array.empty))
				)
			),
			Record.toEntries
		),
		entry => {
			const first = entry[1][0]
			const points = Array.flatMap(entry[1], point =>
				Option.toArray(parsedPointOf(point, group.skew, {histogram: kind === 'histogram'}))
			)
			if (Array.isArrayEmpty(points)) return []
			return [
				{
					attributes: attributesOf(Option.getOrElse(first.attributes, Array.empty)),
					description: Option.getOrElse(metric.description, Function.constant('')),
					kind,
					monotonic: Option.match(metric.sum, {
						onNone: Function.constFalse,
						onSome: sum => Option.getOrElse(sum.isMonotonic, Function.constTrue)
					}),
					name: metric.name,
					points,
					sender: group.sender,
					temporality,
					unit: Option.getOrElse(metric.unit, Function.constant(''))
				} satisfies ParsedMetric
			]
		}
	)
}

// The rows a metrics export stores: one per series with the points it reported, all under the sender their resource names.
export function metricsOf(payload: MetricsRequest, receivedAt: DateTime.Utc) {
	const groups = pipe(
		payload.resourceMetrics,
		Option.getOrElse(Array.empty),
		Array.map(group => ({
			sender: senderOf(group.resource),
			...pipe(
				group.scopeMetrics,
				Option.getOrElse(Array.empty),
				Array.flatMap(scope => Option.getOrElse(scope.metrics, Array.empty)),
				readRecords
			)
		})),
		Array.map(group => ({
			...group,
			skew: skewOf(
				Array.flatMap(group.records, metric =>
					pipe(
						Option.getOrElse(dataPointsOf(metric), Array.empty),
						Array.getSomes,
						Array.flatMap(point => Option.toArray(point.timeUnixNano))
					)
				),
				receivedAt
			)
		}))
	)
	return {
		metrics: pipe(
			groups,
			Array.flatMap(group => Array.map(group.records, metric => ({group, metric}))),
			Array.flatMap(entry => parsedOf(entry.metric, entry.group))
		),
		rejected: {malformed: Number.sumAll(Array.map(groups, group => group.malformed))}
	}
}

// The rows an export stores: one per series with its points as plain JSON, times as epoch milliseconds.
export function storedMetrics(parsed: readonly ParsedMetric[]) {
	return Array.map(parsed, metric => ({
		attributes: Schema.encodeSync(Schema.fromJsonString(Attributes))(metric.attributes),
		description: metric.description,
		kind: kindNumber(metric.kind),
		monotonic: metric.monotonic,
		name: metric.name,
		points: Array.map(
			metric.points,
			point =>
				({
					bounds: point.bounds,
					buckets: point.buckets,
					count: Option.getOrElse(point.count, Function.constNull),
					max: Option.getOrElse(point.max, Function.constNull),
					min: Option.getOrElse(point.min, Function.constNull),
					start: Option.getOrElse(point.start, Function.constNull),
					sum: Option.getOrElse(point.sum, Function.constNull),
					time: point.time,
					value: Option.getOrElse(point.value, Function.constNull)
				}) satisfies ParsedMetricPointEncoded
		),
		run: pipe(metric.sender.run, Option.map(DateTime.toEpochMillis), Option.getOrElse(Function.constNull)),
		runtime: metric.sender.runtime,
		service: metric.sender.service,
		temporality: metric.temporality,
		unit: metric.unit,
		version: Option.getOrElse(metric.sender.version, Function.constNull)
	}))
}
