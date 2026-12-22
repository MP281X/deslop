import {Array, Effect, HashMap, Number, Option, Schema, SchemaTransformation, String, Struct, pipe} from 'effect'
import type {DateTime} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'
import {Model} from 'effect/schema'

import {SERVICE_NAMES} from '@deslop/components/apps'
import {AppName, Runtime, TelemetryError} from '@deslop/runtime/shared/activity'
import {RpcMember} from '@deslop/runtime/shared/auth'
import {DateTimeUtcFromFiniteMillis, DurationFromFiniteMillis, TimeFrame} from '@deslop/runtime/shared/time'

// What a read of a trace the store keeps nothing of says.
export const MISSING =
	'No kept telemetry has this trace id: check the id, check ingestion with check_ingestion, or reproduce it if it is older than thirty days.'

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

	// The locator of a span's parent in the same trace.
	static readonly parentOf = (span: {readonly parentSpanId: Option.Option<SpanId>; readonly traceId: TraceId}) =>
		Option.map(span.parentSpanId, spanId => SpanLocator.make({spanId, traceId: span.traceId}))

	// Whether two records name the same span.
	static readonly same = (
		self: {readonly spanId: SpanId; readonly traceId: TraceId},
		that: {readonly spanId: SpanId; readonly traceId: TraceId}
	) => self.spanId === that.spanId && self.traceId === that.traceId

	// The text a DOM attribute, a row id or a share button carries; `trace:span`, split again by the MCP App.
	static readonly key = (span: {readonly spanId: SpanId; readonly traceId: TraceId}) => `${span.traceId}:${span.spanId}`
}

// The first 53 bits of a record's digest, exact in a number and usable as its row id.
export type LogId = typeof LogId.Type
export const LogId = pipe(Schema.Int, Schema.brand('ScopeLogId'))

export type ServiceName = typeof ServiceName.Type
export const ServiceName = pipe(Schema.String, Schema.brand('ScopeServiceName'))

export type ReleaseVersion = typeof ReleaseVersion.Type
export const ReleaseVersion = pipe(Schema.String, Schema.brand('ScopeReleaseVersion'))

// An attribute's one value: a string, number or boolean as OTLP wrapped it, unwrapped; anything else stays as sent.
export type Attributes = typeof Attributes.Type
export const Attributes = Schema.Record(Schema.String, Schema.Json)

export type StoredAttributes = typeof StoredAttributes.Type
// Attributes as stored: text that is no record of them reads as none, so one such row never fails a page of them.
export const StoredAttributes = Schema.fromJsonString(Attributes).pipe(
	Schema.catchDecoding(() => Effect.succeedSome({}))
)

// The stored tables: hex ids become blobs, each sender and SQL statement is stored once, and rows name them by id.

export class RetainedOperations extends Model.Class<RetainedOperations>('RetainedOperations')({
	failures: Schema.Int,
	resource: Schema.Int,
	runs: Schema.Int
}) {
	static readonly table = 'retained_operations'
}

// One sender; UNIQUE keeps NULLs apart, so its index compares an absent run or release as a marker no real one takes.
export class StoredResource extends Model.Class<StoredResource>('StoredResource')({
	id: Schema.Int,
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
	end: DateTimeUtcFromFiniteMillis,
	id: Schema.Int,
	// Whether it was kept when it turned a day old; until then it may still be dropped as routine.
	judged: Model.BooleanSqlite,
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
	// Whether Gateway identified its sender; an anonymous export never replaces an identified span.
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
	// Whether Gateway identified its sender; an identified export replaces an anonymous record with the same digest.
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

// Waterfall geometry and failure messages, without attributes or log bodies.
export class SpanMetadata extends Schema.Class<SpanMetadata, {readonly brand: unique symbol}>('scope/SpanMetadata')({
	...Struct.pick(StoredResource.fields, ['run', 'runtime', 'service', 'version']),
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
}) {}

// One span, read from OTLP once on arrival; queries answer it with hex ids, its sender and its whole attributes.
export class Span extends SpanMetadata.extend<Span>('scope/Span')({attributes: StoredAttributes}) {}

// One log record; the identity of one that carries no id of its own is the digest of what it carries.
export class Log extends Schema.Class<Log, {readonly brand: unique symbol}>('scope/Log')({
	...Struct.pick(StoredResource.fields, ['run', 'runtime', 'service', 'version']),
	attributes: StoredAttributes,
	id: StoredLog.fields.id,
	message: StoredLog.fields.message,
	// When its export arrived; a log that names no stored trace starts one then.
	receivedAt: StoredTrace.fields.receivedAt,
	// OTLP's severity number: 17 and above is an error.
	severity: StoredLog.fields.severity,
	spanId: Schema.OptionFromNullOr(SpanId),
	time: StoredLog.fields.time,
	traceId: Schema.OptionFromNullOr(TraceId)
}) {}

export class OperationTrace extends Schema.Class<OperationTrace, {readonly brand: unique symbol}>(
	'scope/OperationTrace'
)({
	duration: Schema.DurationFromMillis,
	failure: Schema.OptionFromOptionalKey(
		Schema.Struct({error: Schema.OptionFromOptionalKey(Schema.String), span: Schema.String})
	),
	id: TraceId,
	label: Schema.OptionFromOptionalKey(Schema.String),
	start: DateTimeUtcFromFiniteMillis
}) {}

// The one run a route's row opens and takes its cause from.
export class TellingRun extends Schema.Class<TellingRun, {readonly brand: unique symbol}>('scope/TellingRun')(
	Struct.pick(OperationTrace.fields, ['failure', 'id', 'start'])
) {}

export type OperationState = typeof OperationState.Type
export const OperationState = Schema.Literals(['failing', 'partial', 'recovered', 'slow', 'healthy'])

// One operation as one side of the app started it: the same name from its web client and its server are two.
export class Operation extends Schema.Class<Operation, {readonly brand: unique symbol}>('scope/Operation')({
	count: Schema.Int,
	failures: Schema.Int,
	name: Schema.String,
	p50Ms: DurationFromFiniteMillis,
	p95Ms: DurationFromFiniteMillis,
	runtime: Runtime,
	state: OperationState,
	// The run its row opens: its newest failed run while it needs a look, else its slowest.
	telling: TellingRun,
	usualMs: Schema.OptionFromOptionalKey(DurationFromFiniteMillis)
}) {}

export class Overview extends Schema.Class<Overview, {readonly brand: unique symbol}>('scope/Overview')({
	apps: Schema.Array(Schema.Struct({name: AppName, operations: Schema.Array(Operation)}))
}) {}

export class TraceSpan extends Schema.Class<TraceSpan, {readonly brand: unique symbol}>('scope/TraceSpan')({
	...Struct.omit(SpanMetadata.fields, ['parentSpanId']),
	depth: Schema.Natural,
	durationMs: DurationFromFiniteMillis,
	// A propagated failure stays one even when the child that failed is outside this read.
	failedChildOmitted: Schema.Boolean.pipe(Schema.withConstructorDefault(Effect.succeed(false))),
	offsetMs: DurationFromFiniteMillis,
	parent: Schema.OptionFromOptionalKey(SpanLocator)
}) {}

export class TraceTree extends Schema.Class<TraceTree, {readonly brand: unique symbol}>('scope/TraceTree')({
	durationMs: DurationFromFiniteMillis,
	failure: Schema.OptionFromOptionalKey(SpanLocator),
	id: TraceId,
	omitted: Schema.Natural.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
	// The span the trace is named and timed by, among those of traces joined to it.
	root: Schema.OptionFromOptionalKey(SpanLocator).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	spans: Schema.Array(TraceSpan),
	start: DateTimeUtcFromFiniteMillis
}) {}

export class TimelineQuery extends Schema.Class<TimelineQuery, {readonly brand: unique symbol}>('scope/TimelineQuery')({
	id: TraceId,
	page: Schema.Natural.pipe(Schema.withConstructorDefault(Effect.succeed(0))),
	span: Schema.OptionFromOptionalKey(SpanLocator)
}) {}

export type TraceRead = typeof TraceRead.Type
export const TraceRead = Schema.TaggedUnion({
	Missing: {},
	Present: {page: Schema.Natural, pages: Schema.Natural, trace: TraceTree}
})

// Where the next page of logs starts: after this record in time, then id, order.
export class LogCursor extends Schema.Class<LogCursor, {readonly brand: unique symbol}>('scope/LogCursor')(
	Struct.pick(Log.fields, ['id', 'time'])
) {
	// The cursor after the last log of a page.
	static readonly after = (log: {readonly id: LogId; readonly time: DateTime.Utc}) =>
		LogCursor.make({id: log.id, time: log.time})
}

export class DiagnosticQuery extends Schema.Class<DiagnosticQuery, {readonly brand: unique symbol}>(
	'scope/DiagnosticQuery'
)({after: Schema.OptionFromOptionalKey(LogCursor), id: TraceId, span: Schema.OptionFromOptionalKey(SpanLocator)}) {}

export class DiagnosticLog extends Schema.Class<DiagnosticLog, {readonly brand: unique symbol}>('scope/DiagnosticLog')(
	Struct.pick(Log.fields, ['id', 'message', 'severity', 'spanId', 'time', 'traceId'])
) {}

export class LogPage extends Schema.Class<LogPage, {readonly brand: unique symbol}>('scope/LogPage')({
	logs: Schema.Array(DiagnosticLog),
	next: Schema.OptionFromOptionalKey(LogCursor)
}) {}

export type DiagnosticRead = typeof DiagnosticRead.Type
export const DiagnosticRead = Schema.TaggedUnion({
	Missing: {},
	Present: {...LogPage.fields, attributes: Schema.OptionFromOptionalKey(Attributes)}
})

export function appName(service: ServiceName) {
	return AppName.make(pipe(service, String.replace(/^@deslop\//u, ''), String.replace(/-(?:server|client|ios)$/u, '')))
}

// The apps under apps/: telemetry from any other program is neither stored nor shown.
export function ourService(service: ServiceName) {
	const name: string = appName(service)
	return Array.some(SERVICE_NAMES, app => app === name)
}

// Trace ids as one JSON parameter, however many a query names.
export type TraceIds = typeof TraceIds.Type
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

// What every list reads of a trace, judged again whenever one of its spans arrives; the sender, name and label are its root's.
export class Trace extends Schema.Class<Trace, {readonly brand: unique symbol}>('scope/Trace')({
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
}) {}

// AppFilter tabs count every retained settled trace, independently of the operations' time frame.
export class RetainedService extends Schema.Class<RetainedService, {readonly brand: unique symbol}>(
	'scope/RetainedService'
)({count: Schema.Int, failures: Schema.Int, service: Span.fields.service}) {
	// Adds up the settled traces and failures of the senders of one app.
	static readonly Total = Struct.makeReducer<{readonly count: number; readonly failures: number}>({
		count: Number.ReducerSum,
		failures: Number.ReducerSum
	})

	// The retained senders of our apps alone.
	static ours(services: readonly RetainedService[]) {
		return Array.filter(services, row => ourService(row.service))
	}
}

// What a trace's row shows beyond its numbers: its label, and the name and messages of the span where it broke.
export const traceDetailFields = {
	...Struct.pick(Trace.fields, ['id', 'label']),
	...Struct.pick(Span.fields, ['error', 'exception']),
	broken: Schema.OptionFromNullOr(Span.fields.name)
}

// An operation counted over a whole range.
export class CountedOperation extends Schema.Class<CountedOperation, {readonly brand: unique symbol}>(
	'scope/CountedOperation'
)({...Struct.omit(Operation.fields, ['telling']), app: AppName, p50Ms: DurationFromFiniteMillis}) {}

// One operation as one side of one app started it. Data equality keys in-memory maps of operations directly.
export class OperationKey extends Schema.Class<OperationKey, {readonly brand: unique symbol}>('scope/OperationKey')(
	Struct.pick(CountedOperation.fields, ['app', 'name', 'runtime'])
) {
	static readonly of = (row: {readonly app: AppName; readonly name: string; readonly runtime: Runtime}) =>
		OperationKey.make({app: row.app, name: row.name, runtime: row.runtime})

	// What each operation's rows carry, in the order the rows came.
	static readonly group = <A, B>(rows: readonly A[], keyOf: (row: A) => OperationKey, valueOf: (row: A) => B) =>
		Array.reduceRight(rows, HashMap.empty<OperationKey, Array.NonEmptyReadonlyArray<B>>(), (groups, row) =>
			HashMap.modifyAt(groups, keyOf(row), held =>
				pipe(held, Option.getOrElse(Array.empty<B>), Array.prepend(valueOf(row)), Option.some)
			)
		)

	// The id a list row and its selection carry.
	static readonly id = (key: {readonly app: AppName; readonly name: string; readonly runtime: Runtime}) =>
		`operation:${key.app}:${key.runtime}:${key.name}` as const
}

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

export type LogLevel = typeof LogLevel.Type
export const LogLevel = Schema.Literals(['debug', 'error', 'info', 'trace', 'warn'])

// The lowest OTLP severity that reads as each level, shared by the display and the log search. Unspecified severity 0 reads as trace everywhere.
export const LOG_LEVELS = {debug: 5, error: 17, info: 9, trace: 0, warn: 13} as const satisfies Record<LogLevel, number>

// A route opened over a range.
export class RouteQuery extends Schema.Class<RouteQuery, {readonly brand: unique symbol}>('scope/RouteQuery')({
	...OperationKey.fields,
	range: TimeFrame
}) {}

// The bar of a latency chart pointed at: its slot's number counted from the epoch, and the app or the route the chart is of, none of them for every app.
export class RunBehind extends Schema.Class<RunBehind, {readonly brand: unique symbol}>('scope/RunBehind')({
	app: Schema.OptionFromOptionalKey(AppName),
	at: Schema.Int,
	operation: Schema.OptionFromOptionalKey(OperationKey),
	range: TimeFrame
}) {}

// How long a route's slowest run took in one slot of the range, and whether any run failed in it.
export class RouteSlot extends Schema.Class<RouteSlot, {readonly brand: unique symbol}>('scope/RouteSlot')({
	at: Schema.Int,
	durationMs: DurationFromFiniteMillis,
	failed: Schema.Boolean
}) {}

// What a route opened adds to its row: its slowest run in each slot it ran in.
export class RouteRuns extends Schema.Class<RouteRuns, {readonly brand: unique symbol}>('scope/RouteRuns')({
	// The number of the slot the range starts in, counted from the epoch, and one slot's length in milliseconds.
	first: Schema.Int,
	slot: Schema.Finite,
	slots: Schema.Array(RouteSlot)
}) {}

export class TrendQuery extends Schema.Class<TrendQuery, {readonly brand: unique symbol}>('scope/TrendQuery')({
	app: AppName,
	range: TimeFrame
}) {}

// A route's small chart: how long its runs took in each of the range's 60 slots, as a hundredth of its slowest slot, and which of the slots saw a failure. Every route of an app has one, so it is sent as small as it is drawn.
export class RouteTrend extends Schema.Class<RouteTrend, {readonly brand: unique symbol}>('scope/RouteTrend')({
	failed: Schema.Array(Schema.Natural),
	name: Schema.String,
	runtime: Runtime,
	slots: Schema.Array(Schema.Natural)
}) {}

export const TelemetryRpcs = RpcGroup.make(
	Rpc.make('telemetry.watch', {error: TelemetryError, payload: TimeFrame, stream: true, success: Overview}),
	// The run a chart's bar opens: its newest failure, else its slowest; none once its slot left the range.
	Rpc.make('telemetry.behind', {error: TelemetryError, payload: RunBehind, success: Schema.OptionFromNullOr(TraceId)}),
	Rpc.make('telemetry.route', {error: TelemetryError, payload: RouteQuery, stream: true, success: RouteRuns}),
	// The small charts beside an app's routes.
	Rpc.make('telemetry.trends', {
		error: TelemetryError,
		payload: TrendQuery,
		stream: true,
		success: Schema.Array(RouteTrend)
	}),
	Rpc.make('telemetry.trace', {error: TelemetryError, payload: TimelineQuery, stream: true, success: TraceRead}),
	Rpc.make('telemetry.diagnostic', {
		error: TelemetryError,
		payload: DiagnosticQuery,
		stream: true,
		success: DiagnosticRead
	})
).middleware(RpcMember)
