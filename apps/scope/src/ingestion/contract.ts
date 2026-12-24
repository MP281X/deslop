import {String, Array, Duration, Effect, Function, Number, Option, Schema, SchemaGetter, Struct, pipe} from 'effect'

import {AppName} from '@deslop/runtime/shared/activity'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {ReleaseVersion, Side, Span, SpanId, TraceId} from '#telemetry/contract.ts'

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
		decode: SchemaGetter.transform(value => Option.filter(value, (id): id is SpanId => !String.isEmpty(id))),
		encode: SchemaGetter.transform(Function.identity)
	})
)

export type TraceIdFromEmpty = typeof TraceIdFromEmpty.Type
export const TraceIdFromEmpty = pipe(
	Schema.OptionFromOptionalKey(Schema.Union([TraceId, Schema.Literal('')])),
	Schema.decodeTo(Schema.Option(Schema.toType(TraceId)), {
		decode: SchemaGetter.transform(value => Option.filter(value, (id): id is TraceId => !String.isEmpty(id))),
		encode: SchemaGetter.transform(Function.identity)
	})
)

export type Attribute = typeof Attribute.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- OTLP wire record: decoding preserves vendor fields, and the ingest path reads each record once without wrapping it.
export const Attribute = Schema.Struct({key: Schema.String, value: Schema.JsonObject})

export type Resource = typeof Resource.Type
// Vendor fields should survive decoding without becoming requirements for other exporters.
// oxlint-disable-next-line @deslop/lint/schema-class -- OTLP wire record: decoding preserves vendor fields, and the ingest path reads each record once without wrapping it.
export const Resource = Schema.Struct({attributes: Schema.OptionFromOptionalKey(Schema.Array(Attribute))}).annotate({
	parseOptions: {onExcessProperty: 'preserve'}
})

export type ExportedLog = typeof ExportedLog.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- OTLP wire record: decoding preserves vendor fields, and the ingest path reads each record once without wrapping it.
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

export class MalformedExportError extends Schema.TaggedError<MalformedExportError, {readonly brand: unique symbol}>()(
	'MalformedExportError',
	{}
) {}

export type RejectedRecords = {readonly malformed: number}

// One signal's instrumentation scope: the library that exported it, and the records it carried under the signal's own key.
function scoped<F extends Schema.Struct.Fields>(fields: F) {
	return Schema.Struct({
		schemaUrl: Schema.OptionFromOptionalKey(Schema.String),
		scope: Schema.OptionFromOptionalKey(Resource),
		...fields
	}).annotate({parseOptions: {onExcessProperty: 'preserve'}})
}

// Each resource carries groups of records under a signal-specific scope key.
function resources<F extends Schema.Struct.Fields>(fields: F) {
	return Schema.OptionFromOptionalKey(
		Schema.Array(
			Schema.Struct({
				resource: Schema.OptionFromOptionalKey(Resource),
				schemaUrl: Schema.OptionFromOptionalKey(Schema.String),
				...fields
			}).annotate({parseOptions: {onExcessProperty: 'preserve'}})
		)
	)
}

export type ExportedSpans = typeof ExportedSpans.Type
export const ExportedSpans = Schema.Struct({
	attributes: Schema.OptionFromOptionalKey(Schema.Array(Attribute)),
	endTimeUnixNano: Schema.OptionFromOptionalKey(Nano),
	events: Schema.OptionFromOptionalKey(
		Schema.Array(
			Schema.Struct({
				attributes: Schema.OptionFromOptionalKey(Schema.Array(Attribute)),
				name: Schema.String,
				timeUnixNano: Nano
			}).annotate({parseOptions: {onExcessProperty: 'preserve'}})
		)
	),
	kind: Schema.OptionFromOptionalKey(Schema.Int),
	links: Schema.OptionFromOptionalKey(
		Schema.Array(
			Schema.Struct({
				attributes: Schema.OptionFromOptionalKey(Schema.Array(Attribute)),
				spanId: SpanId,
				traceId: TraceId
			}).annotate({parseOptions: {onExcessProperty: 'preserve'}})
		)
	),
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
})
	.annotate({parseOptions: {onExcessProperty: 'preserve'}})
	.pipe(record, Schema.Array, Schema.OptionFromOptionalKey)

export type TracesRequest = typeof TracesRequest.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- OTLP wire record: decoding preserves vendor fields, and the ingest path reads each record once without wrapping it.
export const TracesRequest = Schema.Struct({
	resourceSpans: resources({scopeSpans: Schema.OptionFromOptionalKey(Schema.Array(scoped({spans: ExportedSpans})))})
})

export type LogsRequest = typeof LogsRequest.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- OTLP wire record: decoding preserves vendor fields, and the ingest path reads each record once without wrapping it.
export const LogsRequest = Schema.Struct({
	resourceLogs: resources({
		scopeLogs: Schema.OptionFromOptionalKey(
			Schema.Array(scoped({logRecords: ExportedLog.pipe(record, Schema.Array, Schema.OptionFromOptionalKey)}))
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
