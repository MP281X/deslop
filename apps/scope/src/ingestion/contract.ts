import {Effect, Option, Schema, pipe} from 'effect'

import {SpanId, TraceId} from '#telemetry/contract.ts'

// Nanoseconds since 1970, as Effect's exporter writes them.
const Nano = pipe(
	Schema.String.check(Schema.isPattern(/^\d{1,20}$/u)),
	Schema.decodeTo(Schema.BigIntFromString),
	Schema.decodeTo(Schema.DurationFromNanos)
)

export type AttributeWire = typeof AttributeWire.Type
export const AttributeWire = Schema.Struct({key: Schema.String, value: Schema.JsonObject})

// Absent is empty.
function list<S extends Schema.Top>(item: S) {
	return pipe(Schema.Array(item), Schema.withDecodingDefaultTypeKey(Effect.succeed([])))
}

export type ResourceWire = typeof ResourceWire.Type
export const ResourceWire = Schema.Struct({attributes: list(AttributeWire)})

const ExportedLogWire = Schema.Struct({
	attributes: list(AttributeWire),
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
	return list(Schema.Struct({resource: Schema.OptionFromOptionalKey(ResourceWire), ...fields}))
}

const ExportedSpans = Schema.Struct({
	attributes: list(AttributeWire),
	endTimeUnixNano: Nano,
	events: list(Schema.Struct({attributes: list(AttributeWire), name: Schema.String})),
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

export type TracesWire = typeof TracesWire.Type
export const TracesWire = Schema.Struct({
	resourceSpans: resources({scopeSpans: list(Schema.Struct({spans: ExportedSpans}))})
})

export type LogsWire = typeof LogsWire.Type
export const LogsWire = Schema.Struct({
	resourceLogs: resources({scopeLogs: list(Schema.Struct({logRecords: ExportedLogWire.pipe(record, list)}))})
})

// Who wrote an export: a caller Gateway identified by tailnet device or sign-in, or an anonymous OTLP exporter.
export type Origin = typeof Origin.Type
export const Origin = Schema.Literals(['identified', 'anonymous'])
