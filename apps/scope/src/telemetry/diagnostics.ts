import type {Cause} from 'effect'
import {Number, Array, Effect, Option, Order, Predicate, Record, Schema, Struct, pipe} from 'effect'

import type {SqlClient, SqlError} from 'effect/sql'
import {SqlSchema} from 'effect/sql'

import {TelemetryError} from '@deslop/runtime/shared/activity'

import {
	DiagnosticLog,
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
	TraceIds
} from './contract.ts'
import {finite} from './numbers.ts'
import {traceTree} from './tree.ts'

// The whole connected component shares one budget, including its roots, failures and the selected span.
export const TIMELINE_SPANS = 512

// What a read's failure says to whoever asked: its own words where it has them, else that the store failed.
export type ReadFailure = SqlError.SqlError | Schema.SchemaError | Cause.NoSuchElementError | TelemetryError
export function toTelemetryError(cause: ReadFailure) {
	return Predicate.isTagged(cause, 'TelemetryError')
		? cause
		: TelemetryError.make({cause: Option.some(cause), message: 'The telemetry storage could not be read or written.'})
}

export function diagnosticReads(sql: SqlClient.SqlClient) {
	// Ids are blobs in SQL and hex outside; `nullif` turns `hex(NULL)`'s '' back into an absence.
	// A single export can be a megabyte. Bound the text too so even 512 wide spans fit a binary frame.
	// Inspection reads complete failures with the selected spans’ attributes.
	const spanColumns = sql`
			lower(hex(traces.traceId)) AS traceId, lower(hex(spans.span)) AS spanId,
			nullif(lower(hex(spans.parent)), '') AS parentSpanId,
			resources.service, resources.runtime, resources.run, substr(resources.version, 1, 512) AS version,
			CASE WHEN length(spans.name) > 2048 THEN substr(spans.name, 1, 2047) || '…' ELSE spans.name END AS name,
			spans.start, CASE WHEN ${finite(sql, sql`spans.duration`)} THEN spans.duration END AS duration, CASE spans.status WHEN 1 THEN 'failed' WHEN 2 THEN 'denied' ELSE 'ok' END AS status,
			spans.kind = 1 AS stream, substr(spans.error, 1, 1024) AS error, substr(spans.exception, 1, 1024) AS exception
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
			pins: Schema.fromJsonString(Schema.Array(SpanLocator)),
			spanId: Schema.OptionFromNullOr(SpanId)
		}),
		Result: Schema.Struct({
			...SpanMetadata.fields,
			failedChildOmitted: Schema.BooleanFromBit,
			stream: Schema.BooleanFromBit,
			total: Schema.Natural,
			visible: Schema.BooleanFromBit
		}),
		execute: query => sql`
			WITH RECURSIVE members AS MATERIALIZED (
				SELECT id, traceId, root, broken, spans FROM traces WHERE traceId IN ${traceIds(query.ids)}
			), essential(id) AS (
				SELECT s.id FROM members m CROSS JOIN spans s ON s.trace = m.id AND s.span IN (m.root, m.broken, unhex(${query.spanId}))
				UNION SELECT (SELECT id FROM spans WHERE trace = m.id ORDER BY start, id LIMIT 1) FROM members m
				UNION SELECT (SELECT id FROM spans WHERE trace = m.id AND kind <> 1 ORDER BY start + coalesce(duration, 0) DESC LIMIT 1) FROM members m
				UNION SELECT s.id FROM json_each(${query.pins}) p CROSS JOIN members m ON m.traceId = unhex(p.value ->> 'traceId')
					CROSS JOIN spans s ON s.trace = m.id AND s.span = unhex(p.value ->> 'spanId')
				-- The longest steps of the whole run, as many as are shown of a long one.
				UNION SELECT id FROM (
					SELECT s.id FROM members m CROSS JOIN spans s ON s.trace = m.id
					CROSS JOIN spans parent ON parent.trace = s.trace AND parent.span = s.parent
					ORDER BY coalesce(s.duration, 0) DESC, s.start, s.id LIMIT 8
				)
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
				-- What the clock, the links and the failures stand on.
				SELECT id FROM ancestors UNION SELECT id FROM failures
			), budget AS (
				SELECT (SELECT sum(spans) FROM members) AS total, count(*) AS fixed FROM anchors
			), bounds AS (
				SELECT total, ${TIMELINE_SPANS} - fixed AS size FROM budget
			), work AS (
				SELECT id FROM spans INDEXED BY spans_by_trace_start
					WHERE trace IN (SELECT id FROM members) AND id NOT IN anchors ORDER BY trace, start, id
				LIMIT (SELECT size FROM bounds)
			), visible(id) AS MATERIALIZED (
				SELECT id FROM anchors UNION ALL SELECT id FROM work
			), chosen(id) AS (
				-- Walk every ancestor of these. UNION breaks cycles and deduplicates
				-- shared parents. Only visible spans go into the response frame.
				SELECT id FROM visible
				UNION SELECT parent.id FROM chosen
					JOIN spans child ON child.id = chosen.id
					JOIN spans parent ON parent.trace = child.trace AND parent.span = child.parent
			)
			SELECT ${spanColumns}, spans.id IN visible AS visible, (SELECT total FROM bounds) AS total,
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
				WITH joined AS (
					SELECT traces.traceId AS trace, links.span, target.traceId AS linkedTrace, links.linkedSpan,
						source.start, links.span = traces.root AND dest.start <= source.start AS started,
						links.linkedSpan = target.root AND dest.start >= source.start AS awaited
					FROM traces CROSS JOIN span_links links ON links.trace = traces.id
					CROSS JOIN spans source ON source.trace = traces.id AND source.span = links.span
					CROSS JOIN traces target ON target.traceId = links.linkedTrace
					CROSS JOIN spans dest ON dest.trace = target.id AND dest.span = links.linkedSpan
					WHERE traces.traceId IN ${traceIds(ids)} AND target.traceId IN ${traceIds(ids)}
				), hung AS (
					-- A run hangs under the span that started it, and a call that began with it or later under the read that waited for it.
					SELECT trace, span, linkedTrace, linkedSpan, start FROM joined WHERE started
					UNION ALL SELECT linkedTrace, linkedSpan, trace, span, start FROM joined WHERE awaited AND NOT started
				)
				-- One link per run, from its earliest source: SQLite takes a row's other columns from where min() found it.
				SELECT lower(hex(trace)) AS traceId, span AS spanId, linkedTrace AS linkedTraceId, linkedSpan AS linkedSpanId,
					min(start) FROM hung GROUP BY trace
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
			name: Schema.String,
			statement: Schema.OptionFromNullOr(Schema.String)
		}),
		execute: locator => sql`
				SELECT spans.attributes, spans.error, spans.exception, spans.name, statements.text AS statement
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
	const timelineOf = Effect.fnUntraced(function* (id: TraceId, ids: readonly TraceId[], spanId: Option.Option<SpanId>) {
		if (Array.isReadonlyArrayEmpty(ids)) return Option.none()
		const links = yield* listLinks(ids)
		const spans = yield* listSpanMetadata({ids, pins: Array.map(links, SpanLink.target), spanId})
		if (Array.isReadonlyArrayNonEmpty(spans)) {
			return Option.some(traceTree(id, spans, spans[0].start, links, spans[0].total))
		}
		return Option.map((yield* earliestLog(ids)).at, start => traceTree(id, [], start, []))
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

	return {
		fragments: {logColumns, logFrom},
		readAttributes: attributesOf,
		readLogs: logsOf,
		readTimeline: Effect.fnUntraced(function* (id: TraceId, spanId: Option.Option<SpanId> = Option.none()) {
			const ids = yield* linkedIds(id)
			const tree = yield* timelineOf(id, ids, spanId)
			if (Option.isNone(tree)) return yield* TelemetryError.make({message: MISSING})
			return {ids, tree: tree.value}
		})
	}
}
