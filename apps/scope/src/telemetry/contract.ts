import {Effect, Option, Schema, SchemaTransformation, String, Struct, pipe} from 'effect'

import {Model} from 'effect/schema'

import {LocalCause} from '@deslop/runtime/shared/cause'
import {DateTimeUtcFromFiniteMillis, DurationFromFiniteMillis} from '@deslop/runtime/shared/time'

export class TelemetryError extends Schema.TaggedError<TelemetryError, {readonly brand: unique symbol}>()(
	'TelemetryError',
	{
		// Neither RPC nor MCP encodes the diagnostic.
		cause: LocalCause,
		message: Schema.String
	}
) {}

export const AppFilter = pipe(
	Schema.String,
	Schema.decode(SchemaTransformation.toLowerCase()),
	Schema.annotateEncoded({description: 'App name, case insensitive, such as "Trips"; omit for every app.'})
)

export type AppName = typeof AppName.Type
export const AppName = pipe(Schema.String, Schema.brand('ScopeAppName'))

export type Runtime = typeof Runtime.Type
export const Runtime = Schema.Literals(['web', 'mobile', 'server', 'unknown'])

// OTLP, URLs and agents may spell hex ids in either case; decoding lowercases them once, so every id in memory compares as stored.
export type TraceId = typeof TraceId.Type
export const TraceId = pipe(
	Schema.String.check(Schema.isPattern(/^[a-fA-F0-9]{32}$/u)),
	Schema.decode(SchemaTransformation.toLowerCase()),
	Schema.check(Schema.isPattern(/^[a-f0-9]{32}$/u)),
	Schema.brand('TraceId')
)

export type SpanId = typeof SpanId.Type
export const SpanId = pipe(
	Schema.String.check(Schema.isPattern(/^[a-fA-F0-9]{16}$/u)),
	Schema.decode(SchemaTransformation.toLowerCase()),
	Schema.check(Schema.isPattern(/^[a-f0-9]{16}$/u)),
	Schema.brand('SpanId')
)

// A span's place: its trace and its own id. Data equality lets it key in-memory maps and sets directly.
export class SpanLocator extends Schema.Class<SpanLocator, {readonly brand: unique symbol}>('scope/SpanLocator')({
	spanId: SpanId,
	traceId: TraceId
}) {
	// The locator of any record that names a span.
	static readonly of = (span: {readonly spanId: SpanId; readonly traceId: TraceId}) =>
		SpanLocator.make({spanId: span.spanId, traceId: span.traceId})

	// Whether two records name the same span.
	static readonly same = (
		self: {readonly spanId: SpanId; readonly traceId: TraceId},
		that: {readonly spanId: SpanId; readonly traceId: TraceId}
	) => self.spanId === that.spanId && self.traceId === that.traceId

	// The place as one text, `trace:span`, to key records and sets.
	static readonly key = (span: {readonly spanId: SpanId; readonly traceId: TraceId}) => `${span.traceId}:${span.spanId}`
}

export const LogId = pipe(Schema.Int, Schema.brand('ScopeLogId'))

export type ServiceName = typeof ServiceName.Type
export const ServiceName = pipe(Schema.String, Schema.brand('ScopeServiceName'))

export type ReleaseVersion = typeof ReleaseVersion.Type
export const ReleaseVersion = pipe(Schema.String, Schema.brand('ScopeReleaseVersion'))

// An attribute's one value: a string, number or boolean as OTLP wrapped it, unwrapped; anything else stays as sent.
export type Attributes = typeof Attributes.Type
export const Attributes = Schema.Record(Schema.String, Schema.Json)

// Attributes as stored: text that is no record of them reads as none, so one such row never fails a page of them.
export const StoredAttributes = Schema.fromJsonString(Attributes).pipe(
	Schema.catchDecoding(() => Effect.succeedSome({}))
)

// The stored tables: hex ids become blobs, each sender and SQL statement is stored once, and rows name them by id.

// One sender; UNIQUE keeps NULLs apart, so its index compares an absent release as a marker no real one takes.
export class StoredResource extends Model.Class<StoredResource>('StoredResource')({
	id: Schema.Int,
	// No longer written, and only rows without one are matched: when the sender's process started, which older rows carry.
	run: Model.FieldOption(Schema.DateTimeUtcFromMillis),
	// A runtime we do not know reads as unknown, so one such sender never fails a list.
	runtime: Runtime.pipe(Schema.catchDecoding(() => Effect.succeedSome('unknown' as const))),
	service: ServiceName,
	version: Model.FieldOption(ReleaseVersion)
}) {
	static readonly table = 'resources'
}

// One `db.query.text`, which spans name instead of repeating it.
export class StoredStatement extends Model.Class<StoredStatement>('StoredStatement')({
	id: Schema.Int,
	text: Schema.String
}) {
	static readonly table = 'statements'
}

// A trace and what its lists show of its root, so no list reads its spans; ids rise in arrival order, so retention drops a range of them.
export class StoredTrace extends Model.Class<StoredTrace>('StoredTrace')({
	broken: Model.FieldOption(Schema.Uint8Array),
	duration: Schema.DurationFromMillis,
	early: Model.FieldOption(DateTimeUtcFromFiniteMillis),
	// Neither written nor read: dropping it rewrites every trace, which outlasts the time an update has to answer.
	end: DateTimeUtcFromFiniteMillis,
	id: Schema.Int,
	// Neither written nor read, like `end`.
	judged: Model.BooleanSqlite,
	name: Schema.String,
	receivedAt: Schema.DateTimeUtcFromMillis,
	resource: Schema.Int,
	root: Model.FieldOption(Schema.Uint8Array),
	rooted: Model.BooleanSqlite,
	spans: Schema.Int,
	start: DateTimeUtcFromFiniteMillis,
	// None for the logs of one export that name no trace.
	traceId: Model.FieldOption(Schema.Uint8Array),
	waits: Model.BooleanSqlite
}) {
	static readonly table = 'traces'
}

// A trace deleted before all its spans were.
export class DroppedTrace extends Model.Class<DroppedTrace>('DroppedTrace')({trace: Schema.Int}) {
	static readonly table = 'dropped_traces'
}

// A trace nobody Gateway knows has added to. Those from before this was noted are not among them.
export class StrangeTrace extends Model.Class<StrangeTrace>('StrangeTrace')({trace: Schema.Int}) {
	static readonly table = 'strange_traces'
}

// A step that failed: its name and sender, under the route it failed in. Its failures and passes name it by id.
export class FailedStep extends Model.Class<FailedStep>('FailedStep')({
	id: Schema.Int,
	name: Schema.String,
	// The time since which its passes are noted, without a gap; none for one that kept no route failing.
	noted: Model.FieldOption(DateTimeUtcFromFiniteMillis),
	runtime: StoredResource.fields.runtime,
	sender: ServiceName,
	service: ServiceName,
	side: StoredResource.fields.runtime,
	step: Schema.String
}) {
	static readonly table = 'steps'
}

// A run that failed, at the step where it broke, in this build of the step's sender.
export class StoredFailure extends Model.Class<StoredFailure>('StoredFailure')({
	at: DateTimeUtcFromFiniteMillis,
	build: Schema.Int,
	error: Model.FieldOption(Schema.String),
	step: Schema.Int,
	// Its own id, which it keeps when it is deleted for room and sent again.
	trace: Schema.Uint8Array,
	version: Model.FieldOption(ReleaseVersion)
}) {
	static readonly table = 'failures'
}

// A run that came through such a step, since the time that one is noted from.
export class StoredPass extends Model.Class<StoredPass>('StoredPass')({
	at: DateTimeUtcFromFiniteMillis,
	build: Schema.Int,
	step: Schema.Int,
	trace: Schema.Uint8Array
}) {
	static readonly table = 'passes'
}

// When a build of a sender was last at work, though nothing it did may be kept.
export class HeardBuild extends Model.Class<HeardBuild>('HeardBuild')({
	at: DateTimeUtcFromFiniteMillis,
	build: Schema.Int,
	runtime: StoredResource.fields.runtime,
	service: ServiceName
}) {
	static readonly table = 'builds'
}

const Durations = Schema.fromJsonString(Schema.Array(Schema.Finite))

// What one operation ran in one quarter of an hour, counted from 1970, and how long each run took in milliseconds, the newest first.
export class QuarterRuns extends Model.Class<QuarterRuns>('QuarterRuns')({
	app: AppName,
	failed: Durations,
	name: Schema.String,
	passed: Durations,
	passes: Schema.Int,
	quarter: Schema.Int,
	runs: Schema.Int,
	runtime: Runtime
}) {
	static readonly table = 'quarters'
}

// What each operation usually took in the week before this quarter, by its id, kept so a start reads it instead of a week of runs.
export class StoredUsual extends Model.Class<StoredUsual>('StoredUsual')({
	quarter: Schema.Int,
	usual: Schema.fromJsonString(Schema.Record(Schema.String, DurationFromFiniteMillis))
}) {
	static readonly table = 'usuals'
}

// A quarter whose runs changed since they were counted.
export class StaleQuarter extends Model.Class<StaleQuarter>('StaleQuarter')({quarter: Schema.Int}) {
	static readonly table = 'stale_quarters'
}

// A quarter of an hour Scope was there to hear in, counted from 1970.
export class HeardQuarter extends Schema.Class<HeardQuarter, {readonly brand: unique symbol}>('scope/HeardQuarter')({
	quarter: Schema.Int
}) {
	static readonly table = 'heard'
}

// A span with constant attribute keys and its SQL statement stripped from its attributes; its row id keys its search entry.
export class StoredSpan extends Model.Class<StoredSpan>('StoredSpan')({
	attributes: Model.JsonFromString(Attributes),
	duration: Model.FieldOption(Schema.DurationFromMillis),
	error: Model.FieldOption(Schema.String),
	exception: Model.FieldOption(Schema.String),
	id: Schema.Int,
	// Whether Gateway identified its sender; an anonymous export never replaces an identified span.
	identified: Model.BooleanSqlite,
	// 0 is work, whose duration is latency; 1 a stream's lifetime, 3 a request no route answered.
	kind: Schema.Literals([0, 1, 3]),
	name: Schema.String,
	parent: Model.FieldOption(Schema.Uint8Array),
	resource: Schema.Int,
	span: Schema.Uint8Array,
	start: DateTimeUtcFromFiniteMillis,
	statement: Model.FieldOption(Schema.Int),
	// 0 ok, 1 failed, 2 denied.
	status: Schema.Literals([0, 1, 2]),
	trace: Schema.Int
}) {
	static readonly table = 'spans'
}

// A log under the trace it names, or under its export's own trace when it names none.
export class StoredLog extends Model.Class<StoredLog>('StoredLog')({
	attributes: Model.JsonFromString(Attributes),
	id: LogId,
	// Neither written nor read: without the column, the release an update falls back to would refuse every log.
	identified: Model.BooleanSqlite,
	message: Schema.String,
	resource: Schema.Int,
	severity: Schema.Int,
	span: Model.FieldOption(Schema.Uint8Array),
	time: DateTimeUtcFromFiniteMillis,
	trace: Schema.Int
}) {
	static readonly table = 'logs'
}

// A link names the trace it points to by id, since that trace may not have arrived.
export class StoredSpanLink extends Model.Class<StoredSpanLink>('StoredSpanLink')({
	linkedSpan: Schema.Uint8Array,
	linkedTrace: Schema.Uint8Array,
	span: Schema.Uint8Array,
	trace: Schema.Int
}) {
	static readonly table = 'span_links'
}

// Timings and failure messages, without attributes or log bodies.
export class SpanMetadata extends Schema.Class<SpanMetadata, {readonly brand: unique symbol}>('scope/SpanMetadata')({
	...Struct.pick(StoredResource.fields, ['runtime', 'service']),
	duration: Schema.DurationFromMillis,
	// The status message of a failed or denied span.
	error: StoredSpan.fields.error,
	// The message of its first exception, which a failure's diagnosis prefers.
	exception: StoredSpan.fields.exception,
	name: StoredSpan.fields.name,
	parentSpanId: Schema.OptionFromNullOr(SpanId),
	spanId: SpanId,
	// Fractional epoch milliseconds, retained by the public DateTime epoch mapping operation.
	start: StoredSpan.fields.start,
	// A denied span was refused a sign-in or a permission: no count, dot or error filter includes it.
	status: Schema.Literals(['ok', 'failed', 'denied']),
	traceId: TraceId
}) {}

// One span, read from OTLP once on arrival; queries answer it with hex ids, its sender and its whole attributes.
export class Span extends SpanMetadata.extend<Span>('scope/Span')({
	...Struct.pick(StoredResource.fields, ['version']),
	attributes: StoredAttributes
}) {}

// One log record.
export class Log extends Schema.Class<Log, {readonly brand: unique symbol}>('scope/Log')({
	...Struct.pick(StoredResource.fields, ['runtime', 'service', 'version']),
	attributes: StoredAttributes,
	id: StoredLog.fields.id,
	message: StoredLog.fields.message,
	// OTLP's severity number: 17 and above is an error.
	severity: StoredLog.fields.severity,
	spanId: Schema.OptionFromNullOr(SpanId),
	time: StoredLog.fields.time,
	traceId: Schema.OptionFromNullOr(TraceId)
}) {}

// A log as it arrives, before it has a row.
export class ArrivingLog extends Schema.Class<ArrivingLog, {readonly brand: unique symbol}>('scope/ArrivingLog')(
	Struct.omit(Log.fields, ['id'])
) {}

export class TraceSpan extends Schema.Class<TraceSpan, {readonly brand: unique symbol}>('scope/TraceSpan')({
	...Struct.omit(SpanMetadata.fields, ['parentSpanId', 'start']),
	depth: Schema.Natural,
	// A propagated failure stays one even when the child that failed is outside this read.
	failedChildOmitted: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
	offsetMs: DurationFromFiniteMillis,
	parent: Schema.OptionFromOptionalKey(SpanLocator),
	// A subscription, or what ran in one: it goes on after the work that started it is done.
	streamed: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false)))
}) {}

export class TraceTree extends Schema.Class<TraceTree, {readonly brand: unique symbol}>('scope/TraceTree')({
	duration: StoredTrace.fields.duration,
	failure: Schema.OptionFromOptionalKey(SpanLocator),
	id: TraceId,
	omitted: Schema.Natural.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
	// The span the trace is named and timed by, among those of traces joined to it.
	root: Schema.OptionFromOptionalKey(SpanLocator).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	spans: Schema.Array(TraceSpan),
	start: DateTimeUtcFromFiniteMillis
}) {}

export class DiagnosticLog extends Schema.Class<DiagnosticLog, {readonly brand: unique symbol}>('scope/DiagnosticLog')(
	Struct.pick(Log.fields, ['id', 'message', 'severity', 'spanId', 'time', 'traceId'])
) {}

export function appName(service: ServiceName) {
	return AppName.make(pipe(service, String.replace(/^@deslop\//u, ''), String.replace(/-(?:server|client|ios)$/u, '')))
}

// Ids as one JSON parameter, however many a query names.
export const RowIds = Schema.fromJsonString(Schema.Array(Schema.Int))
export const TraceIds = Schema.fromJsonString(Schema.Array(TraceId))

// A span's link into another trace: the work it started reads as part of the trace that linked it.
export class SpanLink extends Schema.Class<SpanLink, {readonly brand: unique symbol}>('scope/SpanLink')({
	linkedSpanId: SpanId,
	linkedTraceId: TraceId,
	spanId: SpanId,
	traceId: TraceId
}) {
	// The span the link points to.
	static readonly target = (link: SpanLink) =>
		SpanLocator.make({spanId: link.linkedSpanId, traceId: link.linkedTraceId})
}

// What a trace's row shows beyond its numbers: the name and messages of the span where it broke.
export const traceDetailFields = {
	id: TraceId,
	...Struct.pick(Span.fields, ['error', 'exception']),
	broken: Schema.OptionFromNullOr(Span.fields.name)
}

// An operation counted over a whole range, as one side of the app started it: the same name from its web client and its server are two.
export class CountedOperation extends Schema.Class<CountedOperation, {readonly brand: unique symbol}>(
	'scope/CountedOperation'
)({
	app: AppName,
	count: Schema.Int,
	failures: Schema.Int,
	name: Schema.String,
	p50Ms: DurationFromFiniteMillis,
	p95Ms: DurationFromFiniteMillis,
	runtime: Runtime,
	// What all its runs took together.
	totalMs: DurationFromFiniteMillis,
	usualMs: Schema.OptionFromOptionalKey(DurationFromFiniteMillis)
}) {}

// One operation as one side of one app started it.
export class OperationKey extends Schema.Class<OperationKey, {readonly brand: unique symbol}>('scope/OperationKey')(
	Struct.pick(CountedOperation.fields, ['app', 'name', 'runtime'])
) {
	// The operation as one text, to key records.
	static readonly id = (key: {readonly app: AppName; readonly name: string; readonly runtime: Runtime}) =>
		`${key.app}:${key.runtime}:${key.name}`
}

// A release an app runs now, or the one it ran before.
export type Release = typeof Release.Type
export const Release = Schema.Literals(['current', 'previous'])

// The side the tools name; a sender of unknown runtime has none.
export type Side = typeof Side.Type
export const Side = Schema.Literals(['web', 'mobile', 'server'])

export const sideOf: (runtime: Runtime) => Option.Option<Side> = Option.liftPredicate(Schema.is(Side))

export type LogLevel = typeof LogLevel.Type
export const LogLevel = Schema.Literals(['debug', 'error', 'info', 'trace', 'warn'])

// The lowest OTLP severity that reads as each level, shared by the answers and the log search. Unspecified severity 0 reads as trace everywhere.
export const LOG_LEVELS = {debug: 5, error: 17, info: 9, trace: 0, warn: 13} as const satisfies Record<LogLevel, number>
