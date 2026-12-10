import {Effect, Function, Number, Option, Predicate, Schema, SchemaGetter, Struct, pipe} from 'effect'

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
	observedTimeUnixNano: Schema.OptionFromOptionalKey(Nano),
	severityNumber: Schema.OptionFromOptionalKey(Schema.Int),
	severityText: Schema.OptionFromOptionalKey(Schema.String),
	spanId: SpanIdFromEmpty,
	// Optional in OTLP, where 0 also means unknown.
	timeUnixNano: Schema.OptionFromOptionalKey(Nano),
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
					Schema.Array(scoped({spans: Schema.OptionFromOptionalKey(Schema.Array(record(ExportedSpan)))}))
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
					Schema.Array(scoped({logRecords: Schema.OptionFromOptionalKey(Schema.Array(record(ExportedLog)))}))
				)
			}).annotate({parseOptions: {onExcessProperty: 'preserve'}})
		)
	)
})

type OtlpNumber = typeof OtlpNumber.Type
// OTLP's number encodings: a double, or an int that may arrive as a decimal string.
const OtlpNumber = Schema.Union([Schema.Finite, Schema.String]).pipe(
	Schema.decodeTo(Schema.Finite, {
		decode: SchemaGetter.transform(value =>
			Predicate.isNumber(value) ? value : Option.getOrElse(Number.parse(value), Function.constant(0))
		),
		encode: SchemaGetter.transform(value => `${value}`)
	})
)

export type MetricDataPoint = typeof MetricDataPoint.Type
export const MetricDataPoint = Schema.Struct({
	asDouble: Schema.OptionFromOptionalKey(OtlpNumber),
	asInt: Schema.OptionFromOptionalKey(OtlpNumber),
	attributes: Schema.OptionFromOptionalKey(Schema.Array(Attribute)),
	// A histogram's own shape: explicit upper bounds and one count per bucket, the last of them unbounded.
	bucketCounts: Schema.OptionFromOptionalKey(Schema.Array(OtlpNumber)),
	count: Schema.OptionFromOptionalKey(OtlpNumber),
	explicitBounds: Schema.OptionFromOptionalKey(Schema.Array(OtlpNumber)),
	max: Schema.OptionFromOptionalKey(OtlpNumber),
	min: Schema.OptionFromOptionalKey(OtlpNumber),
	startTimeUnixNano: Schema.OptionFromOptionalKey(Nano),
	sum: Schema.OptionFromOptionalKey(OtlpNumber),
	timeUnixNano: Schema.OptionFromOptionalKey(Nano)
}).annotate({parseOptions: {onExcessProperty: 'preserve'}})

export type ExportedMetric = typeof ExportedMetric.Type
export const ExportedMetric = Schema.Struct({
	description: Schema.OptionFromOptionalKey(Schema.String),
	gauge: Schema.OptionFromOptionalKey(
		Schema.Struct({dataPoints: Schema.OptionFromOptionalKey(Schema.Array(record(MetricDataPoint)))})
	),
	histogram: Schema.OptionFromOptionalKey(
		Schema.Struct({
			aggregationTemporality: Schema.OptionFromOptionalKey(Schema.Int),
			dataPoints: Schema.OptionFromOptionalKey(Schema.Array(record(MetricDataPoint)))
		}).annotate({parseOptions: {onExcessProperty: 'preserve'}})
	),
	name: Schema.String,
	sum: Schema.OptionFromOptionalKey(
		Schema.Struct({
			aggregationTemporality: Schema.OptionFromOptionalKey(Schema.Int),
			dataPoints: Schema.OptionFromOptionalKey(Schema.Array(record(MetricDataPoint))),
			isMonotonic: Schema.OptionFromOptionalKey(Schema.Boolean)
		}).annotate({parseOptions: {onExcessProperty: 'preserve'}})
	),
	unit: Schema.OptionFromOptionalKey(Schema.String)
}).annotate({parseOptions: {onExcessProperty: 'preserve'}})

export type MetricsRequest = typeof MetricsRequest.Type
export const MetricsRequest = Schema.Struct({
	resourceMetrics: Schema.OptionFromOptionalKey(
		Schema.Array(
			Schema.Struct({
				resource: Schema.OptionFromOptionalKey(Resource),
				schemaUrl: Schema.OptionFromOptionalKey(Schema.String),
				scopeMetrics: Schema.OptionFromOptionalKey(
					Schema.Array(scoped({metrics: Schema.OptionFromOptionalKey(Schema.Array(record(ExportedMetric)))}))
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
