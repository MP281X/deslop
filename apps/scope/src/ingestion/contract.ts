import {Effect, Option, Schema, pipe} from 'effect'

import {SpanId, TraceId} from '#telemetry/contract.ts'

// Nanoseconds since 1970, as Effect's exporter writes them.
const Nano = pipe(
	Schema.String.check(Schema.isPattern(/^\d{1,20}$/u)),
	Schema.decodeTo(Schema.BigIntFromString),
	Schema.decodeTo(Schema.DurationFromNanos)
)

export type Attribute = typeof Attribute.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- OTLP wire record: the ingest path reads each record once without wrapping it.
export const Attribute = Schema.Struct({key: Schema.String, value: Schema.JsonObject})

// Absent is empty.
function list<S extends Schema.Top>(item: S) {
	return pipe(Schema.Array(item), Schema.withDecodingDefaultTypeKey(Effect.succeed([])))
}

export type Resource = typeof Resource.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- OTLP wire record: the ingest path reads each record once without wrapping it.
export const Resource = Schema.Struct({attributes: list(Attribute)})

// oxlint-disable-next-line @deslop/lint/schema-class -- OTLP wire record: the ingest path reads each record once without wrapping it.
const ExportedLog = Schema.Struct({
	attributes: list(Attribute),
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
	return list(Schema.Struct({resource: Schema.OptionFromOptionalKey(Resource), ...fields}))
}

const ExportedSpans = Schema.Struct({
	attributes: list(Attribute),
	endTimeUnixNano: Nano,
	events: list(Schema.Struct({attributes: list(Attribute), name: Schema.String})),
	kind: Schema.OptionFromOptionalKey(Schema.Int),
	links: list(Schema.Struct({spanId: SpanId, traceId: TraceId})),
	name: Schema.String,
	parentSpanId: Schema.OptionFromOptionalKey(SpanId),
	spanId: SpanId,
	startTimeUnixNano: Nano,
	status: Schema.OptionFromOptionalKey(
		Schema.Struct({code: Schema.OptionFromOptionalKey(Schema.Int), message: Schema.OptionFromOptionalKey(Schema.Json)})
	),
	traceId: TraceId
}).pipe(record, list)

export type TracesRequest = typeof TracesRequest.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- OTLP wire record: the ingest path reads each record once without wrapping it.
export const TracesRequest = Schema.Struct({
	resourceSpans: resources({scopeSpans: list(Schema.Struct({spans: ExportedSpans}))})
})

export type LogsRequest = typeof LogsRequest.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- OTLP wire record: the ingest path reads each record once without wrapping it.
export const LogsRequest = Schema.Struct({
	resourceLogs: resources({scopeLogs: list(Schema.Struct({logRecords: ExportedLog.pipe(record, list)}))})
})

// Who wrote an export: a caller Gateway identified by tailnet device or sign-in, or an anonymous OTLP exporter.
export type Origin = typeof Origin.Type
export const Origin = Schema.Literals(['identified', 'anonymous'])
