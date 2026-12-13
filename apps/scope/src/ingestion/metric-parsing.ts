import type {Duration} from 'effect'
import {Array, DateTime, Function, Number, Option, Record, Schema, pipe} from 'effect'

import type {Attribute, ExportedMetric, MetricsRequest, SetNano} from './contract.ts'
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

// The series number of a kind, as the stored rows keep it.
function kindNumber(kind: MetricKind) {
	if (kind === 'counter') return 0
	if (kind === 'gauge') return 1
	return 2
}

// One point with the figures its kind reports, at its time moved back by its group's skew; decoding guarantees the time.
function pointOf(
	point: {readonly attributes: Option.Option<readonly Attribute[]>; readonly timeUnixNano: SetNano},
	skew: Duration.Duration,
	figures: Omit<ParsedMetricPoint, 'time'>
) {
	return Option.map(point.timeUnixNano, time => ({
		attributes: attributesOf(Option.getOrElse(point.attributes, Array.empty)),
		parsed: {...figures, time: DateTime.toEpochMillis(instantOf(shifted(time, skew)))} satisfies ParsedMetricPoint
	}))
}

const NO_FIGURES = {
	bounds: [],
	buckets: [],
	count: Option.none(),
	max: Option.none(),
	min: Option.none(),
	sum: Option.none(),
	value: Option.none()
} satisfies Omit<ParsedMetricPoint, 'time'>

type MetricGroup = {
	readonly malformed: number
	readonly records: readonly ExportedMetric[]
	readonly sender: ReturnType<typeof senderOf>
	readonly skew: Duration.Duration
}

// One metric's series: its data points under its one kind, which decoding guarantees, grouped by label set, since a series is its sender, name and one set of labels. A sum or gauge point keeps its one value; a histogram point what it reported, an extreme or sum it left out staying absent rather than zero. Points that failed to decode are counted as rejected; their siblings stay.
function parsedOf(metric: ExportedMetric, group: MetricGroup) {
	const shape = Option.getOrElse(
		Option.firstSomeOf([
			Option.map(metric.sum, sum => ({
				kind: 'counter' as const,
				monotonic: sum.isMonotonic,
				temporality: sum.aggregationTemporality
			})),
			Option.map(metric.histogram, histogram => ({
				kind: 'histogram' as const,
				monotonic: false,
				temporality: histogram.aggregationTemporality
			}))
		]),
		() => ({kind: 'gauge' as const, monotonic: false, temporality: 2 as const})
	)
	const candidates =
		shape.kind === 'histogram'
			? pipe(
					metric.histogram,
					Option.flatMap(histogram => histogram.dataPoints),
					Option.getOrElse(Array.empty),
					Array.map(
						Option.flatMap(point =>
							pointOf(point, group.skew, {
								...NO_FIGURES,
								bounds: point.explicitBounds,
								buckets: point.bucketCounts,
								count: Option.some(point.count),
								max: point.max,
								min: point.min,
								sum: point.sum
							})
						)
					)
				)
			: pipe(
					Option.firstSomeOf([
						Option.flatMap(metric.sum, sum => sum.dataPoints),
						Option.flatMap(metric.gauge, gauge => gauge.dataPoints)
					]),
					Option.getOrElse(Array.empty),
					Array.map(
						Option.flatMap(point =>
							pointOf(point, group.skew, {
								...NO_FIGURES,
								value: Option.orElse(point.asDouble, Function.constant(point.asInt))
							})
						)
					)
				)
	const read = Array.getSomes(candidates)
	return {
		malformed: candidates.length - read.length,
		metrics: pipe(
			read,
			Array.groupBy(point => Schema.encodeSync(Schema.fromJsonString(Attributes))(point.attributes)),
			Record.values,
			Array.map(
				points =>
					({
						attributes: points[0].attributes,
						kind: shape.kind,
						monotonic: shape.monotonic,
						name: metric.name,
						points: Array.map(points, point => point.parsed),
						sender: group.sender,
						temporality: shape.temporality,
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
						[
							...pipe(
								metric.sum,
								Option.flatMap(shape => shape.dataPoints),
								Option.getOrElse(Array.empty)
							),
							...pipe(
								metric.gauge,
								Option.flatMap(shape => shape.dataPoints),
								Option.getOrElse(Array.empty)
							),
							...pipe(
								metric.histogram,
								Option.flatMap(shape => shape.dataPoints),
								Option.getOrElse(Array.empty)
							)
						],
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
