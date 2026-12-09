import type {Duration} from 'effect'
import {Array, DateTime, Function, Number, Option, pipe} from 'effect'

import type {ExportedMetric, MetricDataPoint, MetricsRequest} from './contract.ts'
import {attributesOf, instantOf, readRecords, senderOf, shifted, skewOf} from './otlp.ts'

import type {Attributes} from '#telemetry/contract.ts'

// One point of a metric series, read from OTLP once on arrival.
export type ParsedMetricPoint = {
	readonly bounds: readonly number[]
	readonly buckets: readonly number[]
	readonly count: Option.Option<number>
	readonly max: Option.Option<number>
	readonly min: Option.Option<number>
	readonly start: Option.Option<DateTime.Utc>
	readonly sum: Option.Option<number>
	readonly time: DateTime.Utc
	readonly value: Option.Option<number>
}

export type ParsedMetric = {
	readonly attributes: Attributes
	readonly description: string
	readonly kind: 'counter' | 'gauge' | 'histogram'
	readonly monotonic: boolean
	readonly name: string
	readonly points: readonly ParsedMetricPoint[]
	readonly sender: ReturnType<typeof senderOf>
	readonly unit: string
}

// What a metric's own data points carry differs by kind: a sum or gauge reports a cumulative value, a histogram its buckets.
function metricPointOf(
	point: MetricDataPoint,
	skew: Duration.Duration,
	options: {readonly histogram: boolean}
): Option.Option<ParsedMetricPoint> {
	return Option.map(point.timeUnixNano, time => ({
		bounds: Option.getOrElse(point.explicitBounds, () => []),
		buckets: Option.getOrElse(point.bucketCounts, () => []),
		count: options.histogram
			? Option.orElse(point.count, () => Option.map(point.bucketCounts, counts => Number.sumAll(counts)))
			: Option.none(),
		max: Option.filter(point.max, () => options.histogram),
		min: Option.filter(point.min, () => options.histogram),
		start: Option.map(point.startTimeUnixNano, begun => instantOf(shifted(begun, skew))),
		sum: Option.filter(point.sum, () => options.histogram),
		time: instantOf(shifted(time, skew)),
		value: options.histogram ? Option.none() : Option.orElse(point.asDouble, () => point.asInt)
	}))
}

function metricPointsOf(metric: ExportedMetric): readonly MetricDataPoint[] {
	const sum = pipe(
		metric.sum,
		Option.flatMap(shape => shape.dataPoints),
		Option.getOrElse(() => [])
	)
	const gauge = pipe(
		metric.gauge,
		Option.flatMap(shape => shape.dataPoints),
		Option.getOrElse(() => [])
	)
	const histogram = pipe(
		metric.histogram,
		Option.flatMap(shape => shape.dataPoints),
		Option.getOrElse(() => [])
	)
	return Array.getSomes([...sum, ...gauge, ...histogram])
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
					Array.flatMap(metricPointsOf(metric), point => Option.toArray(point.timeUnixNano))
				),
				receivedAt
			)
		}))
	)
	const metrics = pipe(
		groups,
		Array.flatMap(group =>
			Array.map(group.records, metric => {
				const shape = Option.match(metric.sum, {
					onNone: () =>
						Option.match(metric.gauge, {
							onNone: () =>
								Option.map(metric.histogram, shape => ({
									dataPoints: shape.dataPoints,
									histogram: true,
									kind: 'histogram' as const,
									monotonic: false
								})),
							onSome: gauge =>
								Option.some({dataPoints: gauge.dataPoints, histogram: false, kind: 'gauge' as const, monotonic: false})
						}),
					onSome: sum =>
						Option.some({
							dataPoints: sum.dataPoints,
							histogram: false,
							kind: 'counter' as const,
							monotonic: Option.getOrElse(sum.isMonotonic, Function.constTrue)
						})
				})
				return Option.map(shape, found => ({
					attributes: attributesOf(Option.getOrElse(metric.attributes, Array.empty)),
					description: Option.getOrElse(metric.description, Function.constant('')),
					kind: found.kind,
					monotonic: found.monotonic,
					name: metric.name,
					points: pipe(
						Option.getOrElse(found.dataPoints, Array.empty),
						Array.getSomes,
						Array.flatMap(point => Option.toArray(metricPointOf(point, group.skew, {histogram: found.histogram})))
					),
					sender: group.sender,
					unit: Option.getOrElse(metric.unit, Function.constant(''))
				}))
			})
		),
		Array.getSomes
	)
	// A point without a time or a value told nothing.
	return {
		metrics: Array.filter(metrics, metric => Array.isReadonlyArrayNonEmpty(metric.points)),
		rejected: {malformed: Number.sumAll(Array.map(groups, group => group.malformed))}
	}
}

// The rows an export stores: one per series with its points as plain JSON, times as epoch milliseconds.
export function storedMetrics(parsed: readonly ParsedMetric[]) {
	return Array.map(parsed, metric => ({
		attributes: JSON.stringify(metric.attributes),
		description: metric.description,
		kind: metric.kind === 'counter' ? 0 : metric.kind === 'gauge' ? 1 : 2,
		monotonic: metric.monotonic,
		name: metric.name,
		points: Array.map(metric.points, point => ({
			bounds: point.bounds,
			buckets: point.buckets,
			count: Option.getOrUndefined(point.count),
			max: Option.getOrUndefined(point.max),
			min: Option.getOrUndefined(point.min),
			start: Option.map(point.start, DateTime.toEpochMillis),
			sum: Option.getOrUndefined(point.sum),
			time: DateTime.toEpochMillis(point.time),
			value: Option.getOrUndefined(point.value)
		})),
		run: Option.getOrUndefined(Option.map(metric.sender.run, DateTime.toEpochMillis)),
		runtime: metric.sender.runtime,
		service: metric.sender.service,
		unit: metric.unit,
		version: Option.getOrUndefined(metric.sender.version)
	}))
}
