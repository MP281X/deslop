import {Effect, Option, Schema, Struct, pipe} from 'effect'

import {AppName} from '@deslop/runtime/shared/activity'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {ReleaseVersion, Side, Span, SpanId, TraceId} from '#telemetry/contract.ts'

// Nanoseconds since 1970, as Effect's exporter writes them.
export const Nano = pipe(
	Schema.String.check(Schema.isPattern(/^\d{1,20}$/u)),
	Schema.decodeTo(Schema.BigIntFromString),
	Schema.decodeTo(Schema.DurationFromNanos)
)

export type Attribute = typeof Attribute.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- OTLP wire record: the ingest path reads each record once without wrapping it.
export const Attribute = Schema.Struct({key: Schema.String, value: Schema.JsonObject})

export type Resource = typeof Resource.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- OTLP wire record: the ingest path reads each record once without wrapping it.
export const Resource = Schema.Struct({attributes: Schema.OptionFromOptionalKey(Schema.Array(Attribute))})

// oxlint-disable-next-line @deslop/lint/schema-class -- OTLP wire record: the ingest path reads each record once without wrapping it.
export const ExportedLog = Schema.Struct({
	attributes: Schema.OptionFromOptionalKey(Schema.Array(Attribute)),
	body: Schema.OptionFromOptionalKey(Schema.JsonObject),
	severityNumber: Schema.Int.check(Schema.isBetween({maximum: 24, minimum: 0})),
	spanId: Schema.OptionFromOptionalKey(SpanId),
	timeUnixNano: Nano,
	traceId: Schema.OptionFromOptionalKey(TraceId)
})

// A record Effect cannot write is none: refusing the whole export for it would stop the app from sending anything for a minute.
function record<A, I>(schema: Schema.Codec<A, I>) {
	return pipe(
		Schema.OptionFromNullOr(schema),
		Schema.catchDecoding(() => Effect.succeedSome(Option.none()))
	)
}

// Each resource carries groups of records under a signal-specific scope key.
function resources<F extends Schema.Struct.Fields>(fields: F) {
	return Schema.OptionFromOptionalKey(
		Schema.Array(Schema.Struct({resource: Schema.OptionFromOptionalKey(Resource), ...fields}))
	)
}

export const ExportedSpans = Schema.Struct({
	attributes: Schema.OptionFromOptionalKey(Schema.Array(Attribute)),
	endTimeUnixNano: Nano,
	events: Schema.OptionFromOptionalKey(
		Schema.Array(
			Schema.Struct({attributes: Schema.OptionFromOptionalKey(Schema.Array(Attribute)), name: Schema.String})
		)
	),
	kind: Schema.OptionFromOptionalKey(Schema.Int),
	links: Schema.OptionFromOptionalKey(Schema.Array(Schema.Struct({spanId: SpanId, traceId: TraceId}))),
	name: Schema.String,
	parentSpanId: Schema.OptionFromOptionalKey(SpanId),
	spanId: SpanId,
	startTimeUnixNano: Nano,
	status: Schema.OptionFromOptionalKey(
		Schema.Struct({code: Schema.OptionFromOptionalKey(Schema.Int), message: Schema.OptionFromOptionalKey(Schema.Json)})
	),
	traceId: TraceId
}).pipe(record, Schema.Array, Schema.OptionFromOptionalKey)

export type TracesRequest = typeof TracesRequest.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- OTLP wire record: the ingest path reads each record once without wrapping it.
export const TracesRequest = Schema.Struct({
	resourceSpans: resources({
		scopeSpans: Schema.OptionFromOptionalKey(Schema.Array(Schema.Struct({spans: ExportedSpans})))
	})
})

export type LogsRequest = typeof LogsRequest.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- OTLP wire record: the ingest path reads each record once without wrapping it.
export const LogsRequest = Schema.Struct({
	resourceLogs: resources({
		scopeLogs: Schema.OptionFromOptionalKey(
			Schema.Array(Schema.Struct({logRecords: ExportedLog.pipe(record, Schema.Array, Schema.OptionFromOptionalKey)}))
		)
	})
})

// Who wrote an export: a caller Gateway identified by tailnet device or sign-in, or an anonymous OTLP exporter.
export type Origin = typeof Origin.Type
export const Origin = Schema.Literals(['identified', 'anonymous'])

// Each service's latest run, the one with the newest stored span start or log time: how much it sent, when it last did, and what it said it was.
export class ServiceRun extends Schema.Class<ServiceRun, {readonly brand: unique symbol}>('scope/ServiceRun')({
	...Struct.pick(Span.fields, ['run', 'runtime', 'service', 'version']),
	entries: Schema.Int,
	lastEvent: DateTimeUtcFromFiniteMillis
}) {}

// An export Ingestion refused: where it went, what it carried and the status it got.
export class RejectedExport extends Schema.Class<RejectedExport, {readonly brand: unique symbol}>(
	'scope/RejectedExport'
)({
	credential: Schema.Literals(['authorization', 'cookie', 'none']),
	route: Schema.Literals(['/v1/traces', '/v1/logs']),
	status: Schema.Int
}) {}

// How often an export was refused alike since the server started, and when it last was.
export class Rejection extends RejectedExport.extend<Rejection>('scope/Rejection')({
	count: Schema.Natural,
	lastAt: DateTimeUtcFromFiniteMillis
}) {}

export class IngestionService extends Schema.Class<IngestionService, {readonly brand: unique symbol}>(
	'scope/IngestionService'
)({
	app: AppName,
	entries: Schema.Int,
	lastEvent: Schema.DateTimeUtcFromString,
	release: Schema.OptionFromOptionalKey(ReleaseVersion),
	runStarted: Schema.Option(Schema.DateTimeUtc),
	side: Schema.OptionFromOptionalKey(Side)
}) {}

export class IngestionRejection extends Schema.Class<IngestionRejection, {readonly brand: unique symbol}>(
	'scope/IngestionRejection'
)({count: Schema.Int, ...RejectedExport.fields, lastAt: Schema.DateTimeUtcFromString}) {}

export class IngestionAnswer extends Schema.Class<IngestionAnswer, {readonly brand: unique symbol}>(
	'scope/IngestionAnswer'
)({
	rejections: Schema.OptionFromOptionalKey(Schema.Array(IngestionRejection)),
	services: Schema.Array(IngestionService)
}) {}
