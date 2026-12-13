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
	readonly sum: Option.Option<number>
	readonly time: number
	readonly value: Option.Option<number>
}

export type ParsedMetric = {
	readonly attributes: Attributes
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

// What a metric's own data points carry differs by kind: a sum or gauge reports a value, a histogram its buckets. A point without a time, or a sum or gauge without a value, is rejected.
function parsedPointOf(point: MetricDataPoint, skew: Duration.Duration, options: {readonly histogram: boolean}) {
	if (options.histogram) {
		return Option.map(point.timeUnixNano, time => ({
			bounds: Option.getOrElse(point.explicitBounds, Function.constant(Array.empty<number>())),
			buckets: Option.getOrElse(point.bucketCounts, Function.constant(Array.empty<number>())),
			count: Option.orElse(point.count, Function.constant(Option.map(point.bucketCounts, Number.sumAll))),
			max: point.max,
			min: point.min,
			sum: point.sum,
			time: DateTime.toEpochMillis(instantOf(shifted(time, skew))),
			value: Option.none<number>()
		}))
	}
	// A sum or gauge point without a value says nothing, and storing it would read as zero.
	const value = Option.orElse(point.asDouble, Function.constant(point.asInt))
	if (Option.isNone(value)) return Option.none()
	return Option.map(point.timeUnixNano, time => ({
		bounds: Array.empty<number>(),
		buckets: Array.empty<number>(),
		count: Option.none<number>(),
		max: Option.none<number>(),
		min: Option.none<number>(),
		sum: Option.none<number>(),
		time: DateTime.toEpochMillis(instantOf(shifted(time, skew))),
		value
	}))
}

// One metric's series: its data points grouped by label set, since a series is its sender, name and one set of labels. Points that failed to decode or carry no time or value are counted as rejected; their siblings stay.
function parsedOf(metric: ExportedMetric, group: MetricGroup) {
	const dataPoints = Option.getOrElse(dataPointsOf(metric), Array.empty)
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
	const read = Array.flatMap(Array.getSomes(dataPoints), point =>
		Option.toArray(
			Option.map(parsedPointOf(point, group.skew, {histogram: kind === 'histogram'}), parsed => ({
				attributes: attributesOf(Option.getOrElse(point.attributes, Array.empty)),
				parsed
			}))
		)
	)
	return {
		malformed: dataPoints.length - read.length,
		metrics: pipe(
			read,
			Array.groupBy(point => Schema.encodeSync(Schema.fromJsonString(Attributes))(point.attributes)),
			Record.values,
			Array.map(
				points =>
					({
						attributes: points[0].attributes,
						kind,
						monotonic: Option.match(metric.sum, {
							onNone: Function.constFalse,
							onSome: sum => Option.getOrElse(sum.isMonotonic, Function.constTrue)
						}),
						name: metric.name,
						points: Array.map(points, point => point.parsed),
						sender: group.sender,
						temporality,
						unit: Option.getOrElse(metric.unit, Function.constant(''))
					}) satisfies ParsedMetric
			)
		)
	}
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
	const parsed = Array.flatMap(groups, group => Array.map(group.records, metric => parsedOf(metric, group)))
	return {
		metrics: Array.flatMap(parsed, entry => entry.metrics),
		// A malformed metric counts once; a well-formed metric counts each point it rejected.
		rejected: {
			malformed:
				Number.sumAll(Array.map(groups, group => group.malformed)) +
				Number.sumAll(Array.map(parsed, entry => entry.malformed))
		}
	}
}

// The rows an export stores: one per series with its points as plain JSON, times as epoch milliseconds.
export function storedMetrics(parsed: readonly ParsedMetric[]) {
	return Array.map(parsed, metric => ({
		attributes: Schema.encodeSync(Schema.fromJsonString(Attributes))(metric.attributes),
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
