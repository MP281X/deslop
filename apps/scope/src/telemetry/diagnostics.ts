import type {Cause} from 'effect'
import {
	Number,
	Array,
	Effect,
	Function,
	Option,
	Order,
	Predicate,
	RcMap,
	Record,
	Schema,
	Stream,
	String,
	Struct,
	SubscriptionRef,
	pipe
} from 'effect'

import type {SqlClient, SqlError} from 'effect/sql'
import {SqlSchema} from 'effect/sql'

import {TelemetryError} from '@deslop/runtime/shared/activity'
import {liveRead} from '@deslop/runtime/shared/live-read'

import {
	DiagnosticLog,
	DiagnosticRead,
	Log,
	LogCursor,
	LogPage,
	MISSING,
	SpanId,
	SpanLink,
	SpanLocator,
	SpanMetadata,
	StoredAttributes,
	StoredSpanLink,
	TraceId,
	TraceIds,
	TraceRead
} from './contract.ts'
import type {DiagnosticQuery, TimelineQuery, Attributes} from './contract.ts'
import {finite} from './numbers.ts'
import {logLevelOf, logSummary} from './shared.ts'
import {traceTree} from './tree.ts'

// The whole connected component shares one budget, including its roots, failures and the selected span.
export const TIMELINE_SPANS = 512

// A page of log lines: most runs fit in one.
const LINES = 100

// What a read's failure says to whoever asked: its own words where it has them, else that the store failed.
export type ReadFailure = SqlError.SqlError | Schema.SchemaError | Cause.NoSuchElementError | TelemetryError
export function toTelemetryError(cause: ReadFailure) {
	return Predicate.isTagged(cause, 'TelemetryError')
		? cause
		: TelemetryError.make({cause: Option.some(cause), message: 'The telemetry storage could not be read or written.'})
}

declare module 'effect/reactivity/Reactivity' {
	interface Keys {
		readonly metrics: never
		readonly traces: never
		readonly [trace: `trace:${string}`]: never
	}
}

export function traceKey(id: TraceId) {
	return `trace:${id}` as const
}

export const diagnosticReads = Effect.fn('Diagnostics.diagnosticReads')(function* (sql: SqlClient.SqlClient) {
	// Ids are blobs in SQL and hex outside; `nullif` turns `hex(NULL)`'s '' back into an absence.
	// A single export can be a megabyte. Bound the text too so even 512 wide spans fit a binary frame.
	// Inspection reads complete failures with the selected spans’ attributes.
	const spanColumns = sql`
			lower(hex(traces.traceId)) AS traceId, lower(hex(spans.span)) AS spanId,
			nullif(lower(hex(spans.parent)), '') AS parentSpanId,
			resources.service, resources.runtime, resources.run, substr(resources.version, 1, 512) AS version,
			CASE WHEN length(spans.name) > 2048 THEN substr(spans.name, 1, 2047) || '…' ELSE spans.name END AS name,
			spans.start, CASE WHEN ${finite(sql, sql`spans.duration`)} THEN spans.duration END AS duration, CASE spans.status WHEN 1 THEN 'failed' WHEN 2 THEN 'denied' ELSE 'ok' END AS status,
			substr(spans.error, 1, 1024) AS error, substr(spans.exception, 1, 1024) AS exception
		`
	const spanFrom = sql`
			FROM chosen CROSS JOIN spans ON spans.id = chosen.id
			CROSS JOIN traces ON traces.id = spans.trace
			CROSS JOIN resources ON resources.id = spans.resource
		`
	const logFacts = sql`
			logs.id, nullif(lower(hex(traces.traceId)), '') AS traceId, nullif(lower(hex(logs.span)), '') AS spanId,
			logs.time, logs.severity, logs.message
		`
	const logColumns = sql`${logFacts}, logs.attributes, traces.receivedAt, resources.service, resources.runtime, resources.run, resources.version`
	const logFrom = sql`FROM logs JOIN traces ON traces.id = logs.trace JOIN resources ON resources.id = logs.resource`
	function traceIds(ids: string) {
		return sql`(SELECT unhex(value) FROM json_each(${ids}))`
	}

	// Select row ids before joining resources or decoding span metadata. The first start and last end
	// can belong to different spans, neither the root. Both are single index seeks per member.
	const listSpanMetadata = SqlSchema.findAll({
		Request: Schema.Struct({
			ids: TraceIds,
			page: Schema.Natural,
			pins: Schema.fromJsonString(Schema.Array(SpanLocator)),
			slowest: Schema.Boolean,
			spanId: Schema.OptionFromNullOr(SpanId)
		}),
		Result: Schema.Struct({
			...SpanMetadata.fields,
			failedChildOmitted: Schema.BooleanFromBit,
			page: Schema.Natural,
			pages: Schema.Natural,
			total: Schema.Natural,
			visible: Schema.BooleanFromBit
		}),
		execute: query => sql`
			WITH RECURSIVE members AS MATERIALIZED (
				SELECT id, traceId, root, broken, spans FROM traces WHERE traceId IN ${traceIds(query.ids)}
			), essential(id) AS (
				SELECT s.id FROM members m CROSS JOIN spans s ON s.trace = m.id AND s.span IN (m.root, m.broken, unhex(${query.spanId}))
				UNION SELECT (SELECT id FROM spans WHERE trace = m.id ORDER BY start, id LIMIT 1) FROM members m
				UNION SELECT (SELECT id FROM spans WHERE trace = m.id ORDER BY start + coalesce(duration, 0) DESC LIMIT 1) FROM members m
				UNION SELECT s.id FROM json_each(${query.pins}) p CROSS JOIN members m ON m.traceId = unhex(p.value ->> 'traceId')
					CROSS JOIN spans s ON s.trace = m.id AND s.span = unhex(p.value ->> 'spanId')
				${
					query.slowest
						? sql`
					-- Only show_trace needs the three slowest children across the complete trace.
					UNION SELECT id FROM (
						SELECT s.id FROM members m CROSS JOIN spans s ON s.trace = m.id
						CROSS JOIN spans parent ON parent.trace = s.trace AND parent.span = s.parent
						ORDER BY coalesce(s.duration, 0) DESC, s.start, s.id LIMIT 3
					)`
						: sql``
				}
			), ancestors(id) AS (
				SELECT id FROM essential WHERE id IS NOT NULL
				UNION SELECT parent.id FROM ancestors
					JOIN spans child ON child.id = ancestors.id
					JOIN spans parent ON parent.trace = child.trace AND parent.span = child.parent
				-- UNION breaks cycles. Even 64 linked traces leave room for every essential span.
				LIMIT 384
			), failures AS (
				SELECT id FROM spans INDEXED BY spans_by_trace_failure
					WHERE trace IN (SELECT id FROM members) AND status = 1 ORDER BY trace, start, id LIMIT 64
			), anchors(id) AS MATERIALIZED (
				-- Keep the clock, links and selection stable as the other spans page.
				SELECT id FROM ancestors UNION SELECT id FROM failures
			), budget AS (
				SELECT (SELECT sum(spans) FROM members) AS total, count(*) AS fixed FROM anchors
			), bounds AS (
				SELECT total, ${TIMELINE_SPANS} - fixed AS size,
					max(1, CAST((total - fixed + ${TIMELINE_SPANS} - fixed - 1) / (${TIMELINE_SPANS} - fixed) AS INTEGER)) AS pages FROM budget
			), window AS (
				SELECT *, min(${query.page}, pages - 1) AS page FROM bounds
			), work AS (
				SELECT id FROM spans INDEXED BY spans_by_trace_start
					WHERE trace IN (SELECT id FROM members) AND id NOT IN anchors ORDER BY trace, start, id
				LIMIT (SELECT size FROM window) OFFSET (SELECT size * page FROM window)
			), visible(id) AS MATERIALIZED (
				SELECT id FROM anchors UNION ALL SELECT id FROM work
			), chosen(id) AS (
				-- Walk every ancestor of this page. UNION breaks cycles and deduplicates
				-- shared parents. Only visible spans go into the response frame.
				SELECT id FROM visible
				UNION SELECT parent.id FROM chosen
					JOIN spans child ON child.id = chosen.id
					JOIN spans parent ON parent.trace = child.trace AND parent.span = child.parent
			)
			SELECT ${spanColumns}, spans.id IN visible AS visible, (SELECT total FROM window) AS total,
				(SELECT page FROM window) AS page, (SELECT pages FROM window) AS pages,
				spans.status = 1 AND EXISTS (
					SELECT 1 FROM spans child WHERE child.trace = spans.trace AND child.parent = spans.span
						AND child.status = 1 AND child.id NOT IN visible
				) AS failedChildOmitted
			${spanFrom} ORDER BY spans.start, spans.id
		`
	})
	const earliestLog = SqlSchema.findOne({
		Request: TraceIds,
		Result: Schema.Struct({at: Schema.OptionFromNullOr(Log.fields.time)}),
		execute: ids => sql`SELECT min(logs.time) AS at FROM logs
				WHERE logs.trace IN (SELECT id FROM traces WHERE traceId IN ${traceIds(ids)})`
	})
	const listLinks = SqlSchema.findAll({
		Request: TraceIds,
		Result: Schema.Struct({
			linkedSpanId: pipe(
				StoredSpanLink.fields.linkedSpan,
				Schema.decodeTo(Schema.flip(Schema.Uint8ArrayFromHex)),
				Schema.decodeTo(SpanId)
			),
			linkedTraceId: pipe(
				StoredSpanLink.fields.linkedTrace,
				Schema.decodeTo(Schema.flip(Schema.Uint8ArrayFromHex)),
				Schema.decodeTo(TraceId)
			),
			spanId: pipe(
				StoredSpanLink.fields.span,
				Schema.decodeTo(Schema.flip(Schema.Uint8ArrayFromHex)),
				Schema.decodeTo(SpanId)
			),
			traceId: TraceId
		}).pipe(Schema.decodeTo(SpanLink)),
		execute: ids => sql`
				-- The walk uses one link per trace, its root's link first, then the earliest source.
				SELECT traceId, spanId, linkedTraceId, linkedSpanId FROM (
					SELECT lower(hex(traces.traceId)) AS traceId, traces.root AS spanId,
						links.linkedTrace AS linkedTraceId, links.linkedSpan AS linkedSpanId,
						row_number() OVER (PARTITION BY traces.id ORDER BY links.span = traces.root DESC,
							source.start, source.id, links.linkedTrace, links.linkedSpan) AS rank
					FROM traces CROSS JOIN span_links links ON links.trace = traces.id
					CROSS JOIN spans source ON source.trace = traces.id AND source.span = links.span
					CROSS JOIN traces target ON target.traceId = links.linkedTrace
					CROSS JOIN spans dest ON dest.trace = target.id AND dest.span = links.linkedSpan
					WHERE traces.traceId IN ${traceIds(ids)} AND target.traceId IN ${traceIds(ids)}
				) WHERE rank = 1
			`
	})
	// The trace and every trace a span link joins to it, either way, up to 64 traces, so one open trace never reads a whole chain of runs.
	const listLinkedTraces = SqlSchema.findAll({
		Request: TraceId,
		Result: Schema.Struct({id: TraceId}),
		execute: id => sql`
				WITH RECURSIVE linked (id) AS (
					SELECT traceId FROM traces WHERE traceId = unhex(${id})
					UNION
					SELECT span_links.linkedTrace FROM linked
					CROSS JOIN traces ON traces.traceId = linked.id CROSS JOIN span_links ON span_links.trace = traces.id
					UNION
					SELECT traces.traceId FROM linked
					CROSS JOIN span_links ON span_links.linkedTrace = linked.id CROSS JOIN traces ON traces.id = span_links.trace
					LIMIT 64
				)
				SELECT lower(hex(id)) AS id FROM linked
			`
	})

	const spanAttributes = SqlSchema.findOneOption({
		Request: SpanLocator,
		Result: Schema.Struct({
			attributes: StoredAttributes,
			error: SpanMetadata.fields.error,
			exception: SpanMetadata.fields.exception,
			failed: Schema.BooleanFromBit,
			name: Schema.String,
			statement: Schema.OptionFromNullOr(Schema.String)
		}),
		execute: locator => sql`
				SELECT spans.attributes, spans.error, spans.exception, spans.name, spans.status = 1 AS failed, statements.text AS statement
				FROM traces JOIN spans ON spans.trace = traces.id
				LEFT JOIN statements ON spans.statement = statements.id
				WHERE traces.traceId = unhex(${locator.traceId}) AND spans.span = unhex(${locator.spanId})
			`
	})

	// Detail pages don't read attribute JSON from any log. search_logs separately exposes log attributes.
	const readLogRows = SqlSchema.findAll({
		Request: Schema.Struct({
			after: Schema.OptionFromNullOr(LogCursor),
			ids: TraceIds,
			limit: Schema.Int,
			span: Schema.OptionFromNullOr(SpanLocator)
		}),
		Result: DiagnosticLog,
		execute: query => {
			const scope = Option.match(Option.fromNullOr(query.span), {
				onNone: () => sql`logs.trace IN (SELECT id FROM traces WHERE traceId IN ${traceIds(query.ids)})`,
				onSome: locator => sql`
						logs.trace = (SELECT id FROM traces WHERE traceId = unhex(${locator.traceId}))
						AND logs.span = unhex(${locator.spanId})`
			})
			return sql`
					SELECT ${logFacts} FROM logs JOIN traces ON traces.id = logs.trace
					WHERE ${scope}
					${Option.match(Option.fromNullOr(query.after), {
						onNone: () => sql``,
						onSome: after => sql`AND (logs.time, logs.id) > (${after.time}, ${after.id})`
					})}
					ORDER BY logs.time, logs.id LIMIT ${Number.increment(query.limit)}
				`
		}
	})

	const linkedIds = Effect.fnUntraced(function* (traceId: TraceId) {
		return pipe(yield* listLinkedTraces(traceId), Array.map(Struct.get('id')), Array.sort(Order.String))
	})
	const timelineOf = Effect.fnUntraced(function* (
		id: TraceId,
		ids: readonly TraceId[],
		options: {
			readonly page?: number
			readonly slowest?: boolean
			readonly span?: Option.Option<SpanLocator>
			readonly spanId?: SpanId
		}
	) {
		if (Array.isReadonlyArrayEmpty(ids)) return TraceRead.cases.Missing.make({})
		const links = yield* listLinks(ids)
		const spans = yield* listSpanMetadata({
			ids,
			page: options.page ?? 0,
			pins: [...Option.toArray(options.span ?? Option.none()), ...Array.map(links, SpanLink.target)],
			slowest: options.slowest ?? false,
			spanId: Option.fromUndefinedOr(options.spanId)
		})
		if (Array.isReadonlyArrayNonEmpty(spans)) {
			return TraceRead.cases.Present.make({
				page: spans[0].page,
				pages: spans[0].pages,
				trace: traceTree(id, spans, spans[0].start, links, spans[0].total)
			})
		}
		const start = (yield* earliestLog(ids)).at
		if (Option.isNone(start)) return TraceRead.cases.Missing.make({})
		return TraceRead.cases.Present.make({page: 0, pages: 1, trace: traceTree(id, [], start.value, [])})
	})
	const attributesOf = Effect.fnUntraced(function* (ids: readonly TraceId[], span: SpanLocator) {
		if (!Array.contains(ids, span.traceId)) return Option.none()
		return Option.map(yield* spanAttributes(span), row => ({
			attributes: Option.match(row.statement, {
				onNone: () => Record.remove(row.attributes, 'db.query.text'),
				onSome: text => Record.set(row.attributes, 'db.query.text', text)
			}),
			error: row.error,
			exception: row.exception,
			failed: row.failed,
			name: row.name
		}))
	})
	const logsOf = Effect.fnUntraced(function* (
		ids: readonly TraceId[],
		span: Option.Option<SpanLocator>,
		after: Option.Option<LogCursor>,
		limit: number
	) {
		const logs = yield* readLogRows({after, ids, limit, span})
		const page = Array.take(logs, limit)
		return LogPage.make({
			logs: page,
			next: pipe(
				Array.last(page),
				Option.filter(() => logs.length > limit),
				Option.map(LogCursor.after)
			)
		})
	})

	// Watch the entry even when it is absent. Linked keys change only when the component does.
	function watchComponent<A, E extends ReadFailure>(
		id: TraceId,
		read: (ids: readonly TraceId[]) => Effect.Effect<A, E>
	) {
		return Stream.unwrap(
			Effect.map(SubscriptionRef.make<readonly TraceId[]>([id]), shown =>
				SubscriptionRef.changes(shown).pipe(
					Stream.changesWith(Schema.toEquivalence(Schema.Array(TraceId))),
					Stream.switchMap(ids => sql.reactive(Array.map(ids, traceKey), Effect.void)),
					liveRead(
						Effect.gen(function* () {
							const ids = yield* linkedIds(id)
							yield* SubscriptionRef.set(shown, Array.match(ids, {onEmpty: () => [id], onNonEmpty: Function.identity}))
							return yield* read(ids)
						})
					),
					Stream.mapError(toTelemetryError)
				)
			)
		)
	}
	const timelines = yield* RcMap.make({
		lookup: (query: TimelineQuery) =>
			watchComponent(query.id, ids => timelineOf(query.id, ids, query)).pipe(
				Stream.changesWith(Schema.toEquivalence(TraceRead)),
				Stream.withSpan('Telemetry.watchTrace', {attributes: {id: query.id, 'rpc.stream': true}}),
				Stream.share({capacity: 1, replay: 1, strategy: 'sliding'})
			)
	})

	return {
		fragments: {logColumns, logFrom},
		readAttributes: attributesOf,
		readLogs: logsOf,
		readTimeline: Effect.fnUntraced(function* (
			id: TraceId,
			options: {readonly slowest?: boolean; readonly spanId?: SpanId} = {}
		) {
			const ids = yield* linkedIds(id)
			const result = yield* timelineOf(id, ids, options)
			if (TraceRead.isAnyOf(['Missing'])(result)) {
				return yield* TelemetryError.make({message: MISSING})
			}
			return {ids, tree: result.trace}
		}),
		watchDiagnostic: (query: DiagnosticQuery) =>
			Stream.changesWith(
				watchComponent(
					query.id,
					Effect.fnUntraced(function* (ids) {
						if (Array.isReadonlyArrayEmpty(ids)) return DiagnosticRead.cases.Missing.make({})
						const attributes = yield* Option.match(query.span, {
							onNone: () => Effect.succeed(Option.none<Attributes>()),
							onSome: span =>
								Effect.map(
									attributesOf(ids, span),
									Option.map(row => row.attributes)
								)
						})
						if (Option.isSome(query.span) && Option.isNone(attributes)) return DiagnosticRead.cases.Missing.make({})
						const page = yield* logsOf(ids, query.span, query.after, LINES)
						return DiagnosticRead.cases.Present.make({
							attributes,
							logs: Array.map(page.logs, log => {
								// One record can be a megabyte, which only the tools read whole: a line on screen is cut to what it can hold.
								const line = logSummary(log.message, logLevelOf(log.severity))
								return DiagnosticLog.make(Struct.assign(log, {message: String.takeLeft(line, 1024)}))
							}),
							next: page.next
						})
					})
				),
				Schema.toEquivalence(DiagnosticRead)
			),
		watchTrace: (query: TimelineQuery) => Stream.unwrap(RcMap.get(timelines, query))
	}
})
