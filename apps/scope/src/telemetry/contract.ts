import {Array, Option, Schema, SchemaGetter, String, Struct, pipe} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'
import {Model} from 'effect/schema'

import {RpcMember} from '@deslop/runtime/shared/auth'
import {DateTimeUtcFromFiniteMillis, DurationFromFiniteMillis, TimeFrame} from '@deslop/runtime/shared/time'

export class TelemetryError extends Schema.TaggedError<TelemetryError>()('TelemetryError', {
	// Keep the diagnostic on the server; neither RPC nor MCP encodes it.
	cause: Schema.decodeTo<Schema.OptionFromOptionalKey<Schema.Unknown>, Schema.OptionFromOptionalKey<Schema.Never>>(
		Schema.OptionFromOptionalKey(Schema.Unknown),
		{decode: SchemaGetter.omit(), encode: SchemaGetter.omit()}
	)(Schema.OptionFromOptionalKey(Schema.Never)),
	message: Schema.String
}) {}

// What a read of a trace the store keeps nothing of says.
export const MISSING =
	'No kept telemetry has this trace id: check the id, check ingestion with check_ingestion, or reproduce it if it is older than thirty days.'

export type TraceId = typeof TraceId.Type
export const TraceId = pipe(
	Schema.String,
	Schema.check(Schema.isPattern(/^[a-fA-F0-9]{32}$/u)),
	Schema.brand('TraceId')
)

export type SpanId = typeof SpanId.Type
export const SpanId = pipe(Schema.String, Schema.check(Schema.isPattern(/^[a-fA-F0-9]{16}$/u)), Schema.brand('SpanId'))

export type SpanLocator = typeof SpanLocator.Type
export const SpanLocator = Schema.Struct({spanId: SpanId, traceId: TraceId})

export function spanKey(span: SpanLocator): string {
	return `${span.traceId}:${span.spanId}`
}

export function locatorOf(span: SpanLocator) {
	return {spanId: span.spanId, traceId: span.traceId}
}

export type LogId = typeof LogId.Type
// The first 53 bits of a record's digest, exact in a number and usable as its row id.
export const LogId = pipe(Schema.Int, Schema.brand('ScopeLogId'))

export type ServiceName = typeof ServiceName.Type
export const ServiceName = pipe(Schema.String, Schema.brand('ScopeServiceName'))

export type AppName = typeof AppName.Type
export const AppName = pipe(Schema.String, Schema.brand('ScopeAppName'))

export type ReleaseVersion = typeof ReleaseVersion.Type
export const ReleaseVersion = pipe(Schema.String, Schema.brand('ScopeReleaseVersion'))

export type Runtime = typeof Runtime.Type
export const Runtime = Schema.Literals(['web', 'mobile', 'server', 'unknown'])

// An attribute's one value: a string, number or boolean as OTLP wrapped it, unwrapped; anything else stays as sent.
export type Attributes = typeof Attributes.Type
export const Attributes = Schema.Record(Schema.String, Schema.Json)

// The stored tables: hex ids become blobs, each sender and SQL statement is stored once, and rows name them by id.

// One sender; UNIQUE keeps NULLs apart, so its index compares an absent run or release as a marker no real one takes.
export class StoredResource extends Model.Class<StoredResource>('StoredResource')({
	id: Schema.Int,
	run: Model.FieldOption(Schema.DateTimeUtcFromMillis),
	runtime: Runtime,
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
	end: DateTimeUtcFromFiniteMillis,
	id: Schema.Int,
	label: Model.FieldOption(Schema.String),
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

// A span with constant attribute keys and its SQL statement stripped from its attributes; its row id keys its search entry.
export class StoredSpan extends Model.Class<StoredSpan>('StoredSpan')({
	attributes: Model.JsonFromString(Attributes),
	duration: Model.FieldOption(Schema.DurationFromMillis),
	error: Model.FieldOption(Schema.String),
	exception: Model.FieldOption(Schema.String),
	id: Schema.Int,
	// Whether Auth identified its sender; an anonymous export never replaces an identified span.
	identified: Model.BooleanSqlite,
	// 0 is work, whose duration is latency; 1 a stream's lifetime, 2 a machine's timer, 3 a request no route answered.
	kind: Schema.Literals([0, 1, 2, 3]),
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
	// Whether Auth identified its sender; an identified export replaces an anonymous record with the same digest.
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

// One span, read from OTLP once on arrival; queries answer it with hex ids, its sender and its whole attributes.
export type Span = typeof Span.Type
export const Span = Schema.Struct({
	...Struct.pick(StoredResource.fields, ['run', 'runtime', 'service', 'version']),
	attributes: Schema.fromJsonString(Attributes),
	// None while the span is still open.
	duration: StoredSpan.fields.duration,
	// The status message of a failed or denied span.
	error: StoredSpan.fields.error,
	// The message of its first exception, which a failure's diagnosis prefers.
	exception: StoredSpan.fields.exception,
	name: StoredSpan.fields.name,
	parentSpanId: Schema.OptionFromNullOr(SpanId),
	spanId: SpanId,
	// Fractional epoch milliseconds, retained by the public DateTime epoch mapping operation.
	start: StoredSpan.fields.start,
	// A denied span failed only on a sign-in it lacked: no count, dot or error filter includes it.
	status: Schema.Literals(['ok', 'failed', 'denied']),
	traceId: TraceId
})

// One log record; the identity of one that carries no id of its own is the digest of what it carries.
export type Log = typeof Log.Type
export const Log = Schema.Struct({
	...Struct.pick(StoredResource.fields, ['run', 'runtime', 'service', 'version']),
	attributes: Schema.fromJsonString(Attributes),
	id: StoredLog.fields.id,
	message: StoredLog.fields.message,
	// When its export arrived; a log that names no stored trace starts one then.
	receivedAt: StoredTrace.fields.receivedAt,
	// OTLP's severity number: 17 and above is an error.
	severity: StoredLog.fields.severity,
	spanId: Schema.OptionFromNullOr(SpanId),
	time: StoredLog.fields.time,
	traceId: Schema.OptionFromNullOr(TraceId)
})

export type OperationTrace = typeof OperationTrace.Type
export const OperationTrace = Schema.Struct({
	duration: Schema.DurationFromMillis,
	failure: Schema.OptionFromOptionalKey(
		Schema.Struct({error: Schema.OptionFromOptionalKey(Schema.String), span: Schema.String})
	),
	id: TraceId,
	label: Schema.OptionFromOptionalKey(Schema.String),
	start: DateTimeUtcFromFiniteMillis
})

// One operation as one side of the app started it: the same name from its web client and its server are two.
export type Operation = typeof Operation.Type
export const Operation = Schema.Struct({
	count: Schema.Int,
	failures: Schema.Int,
	name: Schema.String,
	p50Ms: DurationFromFiniteMillis,
	p95Ms: DurationFromFiniteMillis,
	runtime: Runtime,
	// The slowest first; an operation exists because a trace started it, so it keeps at least that one.
	traces: Schema.NonEmptyArray(OperationTrace)
})

export type Overview = typeof Overview.Type
export const Overview = Schema.Struct({
	apps: Schema.Array(Schema.Struct({name: AppName, operations: Schema.Array(Operation)}))
})

// Waterfall geometry and failure messages, without attributes or log bodies.
export type SpanMetadata = typeof SpanMetadata.Type
export const SpanMetadata = Span.mapFields(fields => Struct.omit(fields, ['attributes']))

export type TraceSpan = typeof TraceSpan.Type
export const TraceSpan = Schema.Struct({
	...Struct.omit(SpanMetadata.fields, ['parentSpanId']),
	depth: Schema.Natural,
	durationMs: DurationFromFiniteMillis,
	offsetMs: DurationFromFiniteMillis,
	parent: Schema.OptionFromOptionalKey(SpanLocator)
})

export type TraceTree = typeof TraceTree.Type
export const TraceTree = Schema.Struct({
	durationMs: DurationFromFiniteMillis,
	failure: Schema.OptionFromOptionalKey(SpanLocator),
	id: TraceId,
	spans: Schema.Array(TraceSpan),
	start: DateTimeUtcFromFiniteMillis
})

export type TraceRead = typeof TraceRead.Type
export const TraceRead = Schema.TaggedUnion({Missing: {}, Present: {trace: TraceTree}})

export type LogCursor = typeof LogCursor.Type
export const LogCursor = Schema.Struct(Struct.pick(Log.fields, ['id', 'time']))

export type DiagnosticQuery = typeof DiagnosticQuery.Type
export const DiagnosticQuery = Schema.Struct({
	after: Schema.OptionFromOptionalKey(LogCursor),
	id: TraceId,
	span: Schema.OptionFromOptionalKey(SpanLocator)
})

export type DiagnosticLog = typeof DiagnosticLog.Type
export const DiagnosticLog = Schema.Struct(
	Struct.pick(Log.fields, ['id', 'message', 'severity', 'spanId', 'time', 'traceId'])
)

export type LogPage = typeof LogPage.Type
export const LogPage = Schema.Struct({logs: Schema.Array(DiagnosticLog), next: Schema.OptionFromOptionalKey(LogCursor)})

export type DiagnosticRead = typeof DiagnosticRead.Type
export const DiagnosticRead = Schema.TaggedUnion({
	Missing: {},
	Present: {...LogPage.fields, attributes: Schema.OptionFromOptionalKey(Attributes)}
})

export function appName(service: ServiceName) {
	return AppName.make(pipe(service, String.replace(/^@deslop\//u, ''), String.replace(/-(?:server|client|ios)$/u, '')))
}

// The apps under apps/: telemetry from any other program is neither stored nor shown.
export const OUR_APPS = ['auth', 'deploy', 'gateway', 'opm', 'portfolio', 'scope', 'stash', 'trips'] as const

export function ourService(service: ServiceName) {
	const name: string = appName(service)
	return Array.some(OUR_APPS, app => app === name)
}

// The retained senders of our apps alone.
export function ourServices(services: readonly RetainedService[]) {
	return Array.filter(services, row => ourService(row.service))
}

export type TraceIds = typeof TraceIds.Type
// Trace ids as one JSON parameter, however many a query names.
export const TraceIds = Schema.fromJsonString(Schema.Array(TraceId))

// A span's link into another trace: the work it started reads as part of the trace that linked it.
export type SpanLink = typeof SpanLink.Type
export const SpanLink = Schema.Struct({linkedSpanId: SpanId, linkedTraceId: TraceId, spanId: SpanId, traceId: TraceId})

export type Trace = typeof Trace.Type
// What every list reads of a trace, judged again whenever one of its spans arrives; the sender, name and label are its root's.
export const Trace = Schema.Struct({
	...Struct.pick(Span.fields, ['run', 'runtime', 'service', 'version']),
	// Where the failure broke: the earliest failed span without a failed child.
	broken: Schema.OptionFromNullOr(SpanId),
	duration: Schema.DurationFromMillis,
	id: TraceId,
	// The root's `trace.label`, which names the run a row stands for.
	label: Schema.OptionFromNullOr(Schema.String),
	name: Schema.String,
	// When its first span or log arrived; retention drops the whole trace from then.
	receivedAt: Schema.DateTimeUtcFromMillis,
	// The span it starts from: one whose parent the trace doesn't hold, the earliest if a skewed clock leaves several.
	root: SpanId,
	// Whether a span without a parent has arrived; children export first, so until then the trace may still be growing.
	rooted: Schema.Boolean,
	spans: Schema.Int,
	start: DateTimeUtcFromFiniteMillis,
	// A subscription or a machine's timer: its lifetime is a wait, not an operation's latency.
	waits: Schema.Boolean
})

// AppFilter tabs count every retained settled trace, independently of the operations' time frame.
export type RetainedService = typeof RetainedService.Type
export const RetainedService = Schema.Struct({count: Schema.Int, failures: Schema.Int, service: Span.fields.service})

export type TraceDetail = typeof TraceDetail.Type
// What a trace's row shows beyond its numbers: its label, and the name and messages of the span where it broke.
export const TraceDetail = Schema.Struct({
	...Struct.pick(Trace.fields, ['id', 'label']),
	...Struct.pick(Span.fields, ['error', 'exception']),
	broken: Schema.OptionFromNullOr(Span.fields.name)
})

// SQL counts the whole range; only the operation's kept traces are decoded separately.
export type CountedOperation = typeof CountedOperation.Type
export const CountedOperation = Schema.Struct({
	...Struct.omit(Operation.fields, ['traces']),
	app: AppName,
	latest: Trace.fields.start
})

// The side the tools name instead of a package suffix; a resource without one falls back to its service name.
export type Side = typeof Side.Type
export const Side = Schema.Literals(['web', 'mobile', 'server'])

// The tool's side: the resource's runtime, else the suffix its service name already carries; unknown names omit it.
export function sideOf(service: ServiceName | AppName, value: Runtime) {
	if (Schema.is(Side)(value)) return Option.some(value)
	if (String.endsWith(service, '-server')) return Option.some('server' as const)
	if (String.endsWith(service, '-client')) return Option.some('web' as const)
	if (String.endsWith(service, '-ios')) return Option.some('mobile' as const)
	return Option.none<Side>()
}

export type SpanFailure = typeof SpanFailure.Type
export const SpanFailure = Schema.Struct(Struct.pick(Span.fields, ['error', 'exception']))

export type LogLevel = typeof LogLevel.Type
export const LogLevel = Schema.Literals(['debug', 'error', 'info', 'trace', 'warn'])

export type SourceLogQuery = typeof SourceLogQuery.Type
// None searches every app.
export const SourceLogQuery = Schema.Struct({
	app: Schema.OptionFromOptionalKey(AppName),
	range: TimeFrame,
	text: Schema.NonEmptyString
})
export type SourceLog = typeof SourceLog.Type
export const SourceLog = Schema.Struct({
	id: LogId,
	level: LogLevel,
	message: Schema.String,
	operation: Schema.String,
	span: Schema.OptionFromNullOr(SpanId),
	spanName: Schema.OptionFromNullOr(Schema.String),
	time: StoredLog.fields.time,
	trace: Schema.OptionFromNullOr(TraceId)
})

export const TelemetryRpcs = RpcGroup.make(
	Rpc.make('telemetry.searchLogs', {error: TelemetryError, payload: SourceLogQuery, success: Schema.Array(SourceLog)}),
	Rpc.make('telemetry.watch', {error: TelemetryError, payload: TimeFrame, stream: true, success: Overview}),
	Rpc.make('telemetry.trace', {
		error: TelemetryError,
		payload: Schema.Struct({id: TraceId}),
		stream: true,
		success: TraceRead
	}),
	Rpc.make('telemetry.diagnostic', {
		error: TelemetryError,
		payload: DiagnosticQuery,
		stream: true,
		success: DiagnosticRead
	})
).middleware(RpcMember)
