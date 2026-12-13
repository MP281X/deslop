import {Array, Duration, Effect, Function, Number, Option, Schema, SchemaGetter, Struct, pipe} from 'effect'

import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {AppName, ReleaseVersion, Side, Span, SpanId, TraceId} from '#telemetry/contract.ts'

export type Nano = typeof Nano.Type
// OTLP accepts decimal strings and safe JSON integers. Encode as decimals so a log's digest does not depend on the input spelling.
export const Nano = pipe(
	Schema.Union([Schema.String.check(Schema.isPattern(/^\d{1,20}$/u)), Schema.Natural]),
	Schema.decodeTo(Schema.BigIntFromString, {
		decode: SchemaGetter.transform(value => `${value}`),
		encode: SchemaGetter.passthrough()
	}),
	Schema.decodeTo(Schema.DurationFromNanos)
)

export type SetNano = typeof SetNano.Type
// OTLP's 0 means a time was never set, the same as an absent one.
export const SetNano = pipe(
	Schema.OptionFromOptionalKey(Nano),
	Schema.decodeTo(Schema.Option(Schema.toType(Nano)), {
		decode: SchemaGetter.transform(value => Option.filter(value, Duration.isPositive)),
		encode: SchemaGetter.transform(Function.identity)
	})
)

export type Severity = typeof Severity.Type
// OTLP's severity scale runs 1 to 24; its 0 means unset, so a text level can stand in. Anything off the scale rejects its record.
export const Severity = pipe(
	Schema.OptionFromOptionalKey(Schema.Int.check(Schema.isBetween({maximum: 24, minimum: 0}))),
	Schema.decodeTo(Schema.Option(Schema.Int.check(Schema.isBetween({maximum: 24, minimum: 1}))), {
		decode: SchemaGetter.transform(value => Option.filter(value, level => level > 0)),
		encode: SchemaGetter.transform(Function.identity)
	})
)

export type SpanIdFromEmpty = typeof SpanIdFromEmpty.Type
// Senders that emit blank IDs should correlate the same way as senders that omit them.
export const SpanIdFromEmpty = pipe(
	Schema.OptionFromOptionalKey(Schema.Union([SpanId, Schema.Literal('')])),
	Schema.decodeTo(Schema.Option(Schema.toType(SpanId)), {
		decode: SchemaGetter.transform(value => Option.filter(value, (id): id is SpanId => id !== '')),
		encode: SchemaGetter.transform(Function.identity)
	})
)

export type TraceIdFromEmpty = typeof TraceIdFromEmpty.Type
export const TraceIdFromEmpty = pipe(
	Schema.OptionFromOptionalKey(Schema.Union([TraceId, Schema.Literal('')])),
	Schema.decodeTo(Schema.Option(Schema.toType(TraceId)), {
		decode: SchemaGetter.transform(value => Option.filter(value, (id): id is TraceId => id !== '')),
		encode: SchemaGetter.transform(Function.identity)
	})
)

export type Attribute = typeof Attribute.Type
export const Attribute = Schema.Struct({key: Schema.String, value: Schema.JsonObject})

export type Resource = typeof Resource.Type
// Vendor fields should survive decoding without becoming requirements for other exporters.
export const Resource = Schema.Struct({attributes: Schema.OptionFromOptionalKey(Schema.Array(Attribute))}).annotate({
	parseOptions: {onExcessProperty: 'preserve'}
})

export type SpanDetails = typeof SpanDetails.Type
export const SpanDetails = Schema.Struct({
	attributes: Schema.OptionFromOptionalKey(Schema.Array(Attribute)),
	events: Schema.OptionFromOptionalKey(
		Schema.Array(
			Schema.Struct({
				attributes: Schema.OptionFromOptionalKey(Schema.Array(Attribute)),
				name: Schema.String,
				timeUnixNano: Nano
			}).annotate({parseOptions: {onExcessProperty: 'preserve'}})
		)
	),
	links: Schema.OptionFromOptionalKey(
		Schema.Array(
			Schema.Struct({
				attributes: Schema.OptionFromOptionalKey(Schema.Array(Attribute)),
				spanId: SpanId,
				traceId: TraceId
			}).annotate({parseOptions: {onExcessProperty: 'preserve'}})
		)
	)
})

// A span as OTLP exports it; Scope reads it once on arrival into a `Span` row.
export type ExportedSpan = typeof ExportedSpan.Type
export const ExportedSpan = Schema.Struct({
	...SpanDetails.fields,
	endTimeUnixNano: Schema.OptionFromOptionalKey(Nano),
	kind: Schema.OptionFromOptionalKey(Schema.Int),
	name: Schema.OptionFromOptionalKey(Schema.String),
	parentSpanId: SpanIdFromEmpty,
	spanId: SpanId,
	startTimeUnixNano: Nano,
	status: Schema.OptionFromOptionalKey(
		Schema.Struct({
			code: Schema.OptionFromOptionalKey(Schema.Int),
			message: Schema.OptionFromOptionalKey(Schema.Json)
		}).annotate({parseOptions: {onExcessProperty: 'preserve'}})
	),
	traceId: TraceId
}).annotate({parseOptions: {onExcessProperty: 'preserve'}})

export type ExportedLog = typeof ExportedLog.Type
export const ExportedLog = Schema.Struct({
	attributes: Schema.OptionFromOptionalKey(Schema.Array(Attribute)),
	body: Schema.OptionFromOptionalKey(Schema.JsonObject),
	observedTimeUnixNano: SetNano,
	severityNumber: Severity,
	severityText: Schema.OptionFromOptionalKey(Schema.String),
	spanId: SpanIdFromEmpty,
	timeUnixNano: SetNano,
	traceId: TraceIdFromEmpty
}).annotate({parseOptions: {onExcessProperty: 'preserve'}})

// A malformed record occupies its place in an otherwise valid export; siblings still decode and no diagnostic is returned to the sender.
function record<A, I>(schema: Schema.Codec<A, I>) {
	return pipe(
		Schema.OptionFromNullOr(schema),
		Schema.catchDecoding(() => Effect.succeedSome(Option.none()))
	)
}

export class MalformedExportError extends Schema.TaggedError<MalformedExportError>()('MalformedExportError', {}) {}

export type RejectedRecords = {readonly malformed: number}

// One signal's instrumentation scope: the library that exported it, and the records it carried under the signal's own key.
function scoped<F extends Schema.Struct.Fields>(fields: F) {
	return Schema.Struct({
		schemaUrl: Schema.OptionFromOptionalKey(Schema.String),
		scope: Schema.OptionFromOptionalKey(Resource),
		...fields
	}).annotate({parseOptions: {onExcessProperty: 'preserve'}})
}

export type TracesRequest = typeof TracesRequest.Type
export const TracesRequest = Schema.Struct({
	resourceSpans: Schema.OptionFromOptionalKey(
		Schema.Array(
			Schema.Struct({
				resource: Schema.OptionFromOptionalKey(Resource),
				schemaUrl: Schema.OptionFromOptionalKey(Schema.String),
				scopeSpans: Schema.OptionFromOptionalKey(
					Schema.Array(scoped({spans: ExportedSpan.pipe(record, Schema.Array, Schema.OptionFromOptionalKey)}))
				)
			}).annotate({parseOptions: {onExcessProperty: 'preserve'}})
		)
	)
})

export type LogsRequest = typeof LogsRequest.Type
export const LogsRequest = Schema.Struct({
	resourceLogs: Schema.OptionFromOptionalKey(
		Schema.Array(
			Schema.Struct({
				resource: Schema.OptionFromOptionalKey(Resource),
				schemaUrl: Schema.OptionFromOptionalKey(Schema.String),
				scopeLogs: Schema.OptionFromOptionalKey(
					Schema.Array(scoped({logRecords: ExportedLog.pipe(record, Schema.Array, Schema.OptionFromOptionalKey)}))
				)
			}).annotate({parseOptions: {onExcessProperty: 'preserve'}})
		)
	)
})

type OtlpNumber = typeof OtlpNumber.Type
// OTLP's number encodings: a double, or an int that may arrive as a decimal string. Any other text fails, so its point is rejected rather than stored as zero.
const OtlpNumber = Schema.Union([
	Schema.Finite,
	Schema.String.check(Schema.isPattern(/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/u)).pipe(
		Schema.decodeTo(Schema.FiniteFromString)
	)
])

type OtlpInt = typeof OtlpInt.Type
// A sum's or gauge's integer, as a safe JSON integer or its decimal string.
const OtlpInt = Schema.Union([
	Schema.Int,
	Schema.String.check(Schema.isPattern(/^-?\d{1,15}$/u)).pipe(Schema.decodeTo(Schema.FiniteFromString))
])

type OtlpCount = typeof OtlpCount.Type
// A histogram's count, a uint64 OTLP sends as a safe JSON integer or its decimal string.
const OtlpCount = Schema.Union([
	Schema.Natural,
	Schema.String.check(Schema.isPattern(/^\d{1,15}$/u)).pipe(Schema.decodeTo(Schema.FiniteFromString))
])

const pointFields = {attributes: Schema.OptionFromOptionalKey(Schema.Array(Attribute)), timeUnixNano: SetNano}

// A point without a time cannot be placed, so it is rejected rather than stored at the epoch.
const pointTimed = Schema.makeFilter((point: {readonly timeUnixNano: SetNano}) =>
	Option.isSome(point.timeUnixNano) ? true : 'a point needs a time'
)

export type NumberDataPoint = typeof NumberDataPoint.Type
// A sum's or gauge's point carries exactly one value: without one it would read as zero, and two disagree.
export const NumberDataPoint = Schema.Struct({
	...pointFields,
	asDouble: Schema.OptionFromOptionalKey(OtlpNumber),
	asInt: Schema.OptionFromOptionalKey(OtlpInt)
})
	.annotate({parseOptions: {onExcessProperty: 'preserve'}})
	.check(
		pointTimed,
		Schema.makeFilter(point =>
			Option.isSome(point.asDouble) === Option.isSome(point.asInt) ? 'a point needs exactly one value' : true
		)
	)

// What makes a histogram point's buckets mean what they say, or the reason they cannot.
function histogramIssue(point: {
	readonly bucketCounts: readonly number[]
	readonly count: number
	readonly explicitBounds: readonly number[]
	readonly max: Option.Option<number>
	readonly min: Option.Option<number>
}) {
	const bounds = point.explicitBounds
	if (
		pipe(
			bounds,
			Array.drop(1),
			Array.some((bound, index) => bound <= (bounds[index] ?? -Infinity))
		)
	) {
		return 'bounds must rise strictly'
	}
	if (Array.isReadonlyArrayEmpty(point.bucketCounts)) {
		return Array.isReadonlyArrayEmpty(bounds) ? true : 'bounds need their buckets'
	}
	if (point.bucketCounts.length !== bounds.length + 1) return 'a histogram needs one bucket past its bounds'
	if (Number.sumAll(point.bucketCounts) !== point.count) return 'buckets must add up to the count'
	return pipe(point.min, Option.zipWith(point.max, Number.isGreaterThan), Option.contains(true))
		? 'min must not exceed max'
		: true
}

export type HistogramDataPoint = typeof HistogramDataPoint.Type
// A histogram's point: finite upper bounds that rise strictly, one count per bucket and one more past the last bound, adding up to its count. OTLP's JSON omits a zero count and empty lists; its min, max and sum are optional.
export const HistogramDataPoint = Schema.Struct({
	...pointFields,
	bucketCounts: Schema.Array(OtlpCount).pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed([]))),
	count: OtlpCount.pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed(0))),
	explicitBounds: Schema.Array(OtlpNumber).pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed([]))),
	max: Schema.OptionFromOptionalKey(OtlpNumber),
	min: Schema.OptionFromOptionalKey(OtlpNumber),
	sum: Schema.OptionFromOptionalKey(OtlpNumber)
})
	.annotate({parseOptions: {onExcessProperty: 'preserve'}})
	.check(pointTimed, Schema.makeFilter(histogramIssue))

type Temporality = typeof Temporality.Type
// OTLP's aggregation temporality as its spec encodes it, an integer: 1 delta, 2 cumulative. Unspecified says nothing about how points add up, so its metric is rejected.
const Temporality = Schema.Literals([1, 2])

export type ExportedMetric = typeof ExportedMetric.Type
// A metric carries exactly one kind. Several, none, or one Scope does not read, such as a summary or an exponential histogram, reject the metric.
export const ExportedMetric = Schema.Struct({
	exponentialHistogram: Schema.OptionFromOptionalKey(Schema.Unknown),
	gauge: Schema.OptionFromOptionalKey(
		Schema.Struct({dataPoints: NumberDataPoint.pipe(record, Schema.Array, Schema.OptionFromOptionalKey)}).annotate({
			parseOptions: {onExcessProperty: 'preserve'}
		})
	),
	histogram: Schema.OptionFromOptionalKey(
		Schema.Struct({
			aggregationTemporality: Temporality,
			dataPoints: HistogramDataPoint.pipe(record, Schema.Array, Schema.OptionFromOptionalKey)
		}).annotate({parseOptions: {onExcessProperty: 'preserve'}})
	),
	name: Schema.String,
	sum: Schema.OptionFromOptionalKey(
		Schema.Struct({
			aggregationTemporality: Temporality,
			dataPoints: NumberDataPoint.pipe(record, Schema.Array, Schema.OptionFromOptionalKey),
			// OTLP's JSON omits false.
			isMonotonic: Schema.Boolean.pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed(false)))
		}).annotate({parseOptions: {onExcessProperty: 'preserve'}})
	),
	summary: Schema.OptionFromOptionalKey(Schema.Unknown),
	unit: Schema.OptionFromOptionalKey(Schema.String)
})
	.annotate({parseOptions: {onExcessProperty: 'preserve'}})
	.check(
		Schema.makeFilter(
			(metric: {
				readonly exponentialHistogram: Option.Option<unknown>
				readonly gauge: Option.Option<unknown>
				readonly histogram: Option.Option<unknown>
				readonly sum: Option.Option<unknown>
				readonly summary: Option.Option<unknown>
			}) => {
				if (Option.isSome(metric.summary) || Option.isSome(metric.exponentialHistogram)) {
					return 'Scope reads sums, gauges and explicit histograms'
				}
				return Array.getSomes([metric.gauge, metric.histogram, metric.sum]).length === 1
					? true
					: 'a metric needs exactly one kind'
			}
		)
	)

export type MetricsRequest = typeof MetricsRequest.Type
export const MetricsRequest = Schema.Struct({
	resourceMetrics: Schema.OptionFromOptionalKey(
		Schema.Array(
			Schema.Struct({
				resource: Schema.OptionFromOptionalKey(Resource),
				schemaUrl: Schema.OptionFromOptionalKey(Schema.String),
				scopeMetrics: Schema.OptionFromOptionalKey(
					Schema.Array(scoped({metrics: ExportedMetric.pipe(record, Schema.Array, Schema.OptionFromOptionalKey)}))
				)
			}).annotate({parseOptions: {onExcessProperty: 'preserve'}})
		)
	)
})

// Who wrote an export: a caller Auth identified by tailnet device or sign-in, or an anonymous OTLP exporter.
export type Origin = typeof Origin.Type
export const Origin = Schema.Literals(['identified', 'anonymous'])

export type ServiceRun = typeof ServiceRun.Type
// Each service's latest run, the one with the newest stored span start or log time: how much it sent, when it last did, and what it said it was.
export const ServiceRun = Schema.Struct({
	...Struct.pick(Span.fields, ['run', 'runtime', 'service', 'version']),
	entries: Schema.Int,
	lastEvent: DateTimeUtcFromFiniteMillis
})

export type Rejection = typeof Rejection.Type
export const Rejection = Schema.Struct({
	count: Schema.Natural,
	credential: Schema.Literals(['authorization', 'cookie', 'none']),
	lastAt: DateTimeUtcFromFiniteMillis,
	route: Schema.Literals(['/v1/traces', '/v1/logs', '/v1/metrics']),
	status: Schema.Int
})

export type RejectedExport = typeof RejectedExport.Type
export const RejectedExport = Schema.Struct(Struct.pick(Rejection.fields, ['credential', 'route', 'status']))

export type IngestionService = typeof IngestionService.Type
export const IngestionService = Schema.Struct({
	app: AppName,
	entries: Schema.Int,
	lastEvent: Schema.DateTimeUtcFromString,
	release: Schema.OptionFromOptionalKey(ReleaseVersion),
	runStarted: Schema.Option(Schema.DateTimeUtc),
	side: Schema.OptionFromOptionalKey(Side)
})

export type IngestionRejection = typeof IngestionRejection.Type
export const IngestionRejection = Schema.Struct({
	count: Schema.Int,
	credential: Schema.Literals(['authorization', 'cookie', 'none']),
	lastAt: Schema.DateTimeUtcFromString,
	route: Schema.Literals(['/v1/traces', '/v1/logs', '/v1/metrics']),
	status: Schema.Int
})

export type IngestionAnswer = typeof IngestionAnswer.Type
export const IngestionAnswer = Schema.Struct({
	rejections: Schema.OptionFromOptionalKey(Schema.Array(IngestionRejection)),
	services: Schema.Array(IngestionService)
})
