import {Array, Effect, Option, Predicate, Schema, Struct, pipe} from 'effect'

import type {SqlClient, SqlConnection, Statement} from 'effect/sql'
import {SqlSchema} from 'effect/sql'

import {APP_NAMES} from '@deslop/components/apps'
import {QUARTER_MS} from '@deslop/components/squares'

import {
	ArrivingLog,
	DroppedTrace,
	RowIds,
	Span,
	SpanLink,
	StaleQuarter,
	StoredLog,
	StoredResource,
	StoredSpan,
	StoredSpanLink,
	StoredStatement,
	StoredTrace,
	StrangeTrace,
	TraceId,
	TraceIds
} from '#telemetry/contract.ts'
import {appOf, arrivingSender} from '#telemetry/senders.ts'

// How many spans one batch deletes, so it gives the database back within a few milliseconds.
export const REMOVED_SPANS = 512

const TraceChange = Schema.Struct({trace: Schema.Int})

export function encodeIds(rows: readonly number[]) {
	return Schema.encodeEffect(RowIds)(rows)
}

export function ingestionStore(sql: SqlClient.SqlClient) {
	// The distinct senders a batch names at this JSON path, added when new; UNIQUE keeps NULLs apart, so the index compares markers for an absent version. Only our apps' senders are stored: another program exporting to the receiver is dropped here, before anything joins it.
	function saveResources(batch: string, path: string) {
		const service = sql`value ->> 'service'`
		return sql`
			INSERT INTO ${sql(StoredResource.table)} (service, runtime, version)
			SELECT DISTINCT ${service}, value ->> 'runtime', value ->> 'version'
			FROM json_each(${batch}, ${path})
			WHERE (${appOf(sql, service)}) IN ${sql.in(APP_NAMES)}
			ON CONFLICT DO NOTHING
		`
	}
	const sender = arrivingSender(sql)
	const arrivingAttributes = sql`(arriving.value ->> 'attributes')`
	// A span's own kind, from what it carries: the constant keys it reads are never stripped from stored attributes.
	function kindOf(attributes: Statement.Fragment, name: Statement.Fragment) {
		return sql`CASE
			WHEN ${attributes} ->> '$."rpc.stream"' = 1 THEN 1
			WHEN ${name} = (${attributes} ->> '$."http.request.method"') || ' (no route)' THEN 3
			ELSE 0
		END`
	}
	// The quarters of an hour the runs among these traces are in are counted again.
	function markQuarters(ids: string) {
		return sql`
			INSERT INTO ${sql(StaleQuarter.table)} (quarter) SELECT DISTINCT CAST(start / ${QUARTER_MS} AS INTEGER) FROM traces
			WHERE id IN (SELECT value FROM json_each(${ids})) AND NOT waits ON CONFLICT DO NOTHING
		`
	}
	// Which traces only strangers wrote to: those one of their exports began, until one of ours adds to it.
	const markStrangers = Effect.fnUntraced(function* (batch: string, path: string, begun: readonly SqlConnection.Row[]) {
		const strange = sql(StrangeTrace.table)
		yield* sql`INSERT INTO ${strange} (trace)
			SELECT value FROM json_each(${yield* Schema.encodeUnknownEffect(RowIds)(Array.map(begun, Struct.get('id')))})
			WHERE NOT ${batch} ->> 'identified'`
		yield* sql`DELETE FROM ${strange} WHERE ${batch} ->> 'identified' AND trace IN (
			SELECT traces.id FROM json_each(${batch}, ${path}) AS arriving JOIN traces ON traces.traceId = unhex(arriving.value ->> 'traceId')
		)`
	})
	// Batch upsert the export, then refresh only its traces through indexed boundary, root and failure lookups; answers them.
	const saveExport = SqlSchema.findAll({
		Request: Schema.fromJsonString(
			Schema.Struct({
				identified: Schema.Boolean,
				links: Schema.Array(SpanLink),
				receivedAt: StoredTrace.fields.receivedAt,
				spans: Schema.Array(Span)
			})
		),
		Result: TraceChange,
		execute: Effect.fnUntraced(function* (batch) {
			yield* saveResources(batch, '$.spans')
			yield* sql`
					INSERT INTO ${sql(StoredStatement.table)} (text)
					SELECT DISTINCT ${arrivingAttributes} ->> '$."db.query.text"' FROM json_each(${batch}, '$.spans') AS arriving
					JOIN resources ON ${sender}
					WHERE json_type(${arrivingAttributes}, '$."db.query.text"') = 'text'
					AND (${batch} ->> 'identified' OR NOT EXISTS (
						SELECT 1 FROM traces JOIN spans ON spans.trace = traces.id
						WHERE traces.traceId = unhex(arriving.value ->> 'traceId') AND spans.span = unhex(arriving.value ->> 'spanId') AND spans.identified
					))
					ON CONFLICT DO NOTHING
				`
			// A trace keeps the time its first span or log arrived.
			const begun = yield* sql`
					INSERT INTO traces (traceId, resource, name, start, duration, spans, rooted, waits, receivedAt)
					SELECT
						unhex(arriving.value ->> 'traceId'), min(resources.id), '', min(arriving.value ->> 'start'), 0, 0, 0, 1,
						${batch} ->> 'receivedAt'
					FROM json_each(${batch}, '$.spans') AS arriving JOIN resources ON ${sender}
					WHERE true
					GROUP BY arriving.value ->> 'traceId'
					ON CONFLICT (traceId) DO NOTHING RETURNING id
				`
			yield* markStrangers(batch, '$.spans', begun)
			// An identified span replacing an anonymous one makes its trace as new as this export, so retention keeps it.
			yield* sql`
					UPDATE traces SET receivedAt = ${batch} ->> 'receivedAt'
					WHERE ${batch} ->> 'identified' AND id IN (
						SELECT spans.trace FROM json_each(${batch}, '$.spans') AS arriving
						JOIN traces AS arrived ON arrived.traceId = unhex(arriving.value ->> 'traceId')
						JOIN spans ON spans.trace = arrived.id AND spans.span = unhex(arriving.value ->> 'spanId')
						WHERE NOT spans.identified
					)
				`
			// Replace retried spans except an identified span by an anonymous export; strip the listed attributes and intern SQL statements.
			const changed = yield* Schema.decodeUnknownEffect(Schema.Array(TraceChange))(
				yield* sql`
					INSERT INTO spans (trace, span, parent, resource, name, kind, start, duration, status, error, exception, statement, attributes, identified)
					SELECT
						traces.id, unhex(arriving.value ->> 'spanId'), unhex(arriving.value ->> 'parentSpanId'), resources.id,
						arriving.value ->> 'name', ${kindOf(arrivingAttributes, sql`arriving.value ->> 'name'`)},
						arriving.value ->> 'start', arriving.value ->> 'duration',
						CASE arriving.value ->> 'status' WHEN 'failed' THEN 1 WHEN 'denied' THEN 2 ELSE 0 END,
						arriving.value ->> 'error', arriving.value ->> 'exception', statements.id,
						json_remove(
							${arrivingAttributes}, '$."db.query.text"', '$."db.system.name"', '$."effect.sql.method"',
							'$."rpc.system.name"', '$."url.scheme"', '$."server.address"', '$."server.port"', '$."url.path"'
						),
						${batch} ->> 'identified'
					FROM json_each(${batch}, '$.spans') AS arriving
					JOIN traces ON traces.traceId = unhex(arriving.value ->> 'traceId')
					JOIN resources ON ${sender}
					LEFT JOIN statements ON statements.text = ${arrivingAttributes} ->> '$."db.query.text"'
					WHERE true
					ON CONFLICT (trace, span) DO UPDATE SET
						parent = excluded.parent, resource = excluded.resource, name = excluded.name, kind = excluded.kind,
						start = CASE WHEN spans.identified = excluded.identified THEN spans.start ELSE excluded.start END, duration = excluded.duration, status = excluded.status, error = excluded.error,
						exception = excluded.exception, statement = excluded.statement, attributes = excluded.attributes,
						identified = excluded.identified
					WHERE (excluded.identified OR NOT spans.identified)
					-- A retry is dated as when it first came, whatever it comes with now, and one that changes nothing leaves the row and its search entry alone.
					AND (spans.parent, spans.resource, spans.name, spans.duration, spans.status,
						spans.error, spans.exception, spans.statement, spans.attributes, spans.identified)
					IS NOT (excluded.parent, excluded.resource, excluded.name, excluded.duration,
						excluded.status, excluded.error, excluded.exception, excluded.statement, excluded.attributes, excluded.identified)
					RETURNING trace
				`
			)
			if (Array.isReadonlyArrayNonEmpty(changed)) {
				const ids = yield* encodeIds(pipe(changed, Array.map(Struct.get('trace')), Array.dedupe))
				// Those they were in, and below those they are in now.
				yield* markQuarters(ids)
				// A waiting trace's root counts as a stream; until it is judged again below, each span is its own kind.
				yield* sql`
						UPDATE spans SET kind = ${kindOf(sql`attributes`, sql`name`)}
						WHERE (trace, span) IN (SELECT id, root FROM traces WHERE waits AND id IN (SELECT value FROM json_each(${ids})))
						AND kind != ${kindOf(sql`attributes`, sql`name`)}
					`
				// Indexed boundary and candidate lookups touch only changed traces, never decode their stored spans. A span sent without a parent outranks one whose parent hasn't arrived, so a late real root still names the trace.
				yield* sql`
						UPDATE traces SET
							root = coalesce((SELECT span FROM spans INDEXED BY spans_by_trace_parent_status
								WHERE trace = traces.id AND parent IS NULL ORDER BY start, span LIMIT 1),
								(SELECT candidate.span FROM spans AS candidate WHERE candidate.trace = traces.id
								AND NOT EXISTS (SELECT 1 FROM spans AS parent WHERE parent.trace = traces.id AND parent.span = candidate.parent)
								ORDER BY candidate.start, candidate.span LIMIT 1),
								(SELECT span FROM spans WHERE trace = traces.id ORDER BY start, span LIMIT 1)),
							broken = (SELECT candidate.span FROM spans AS candidate WHERE candidate.trace = traces.id AND candidate.status = 1
								AND NOT EXISTS (SELECT 1 FROM spans AS child WHERE child.trace = traces.id AND child.parent = candidate.span AND child.status = 1)
								ORDER BY candidate.start, candidate.span LIMIT 1),
							rooted = EXISTS (SELECT 1 FROM spans WHERE trace = traces.id AND parent IS NULL)
						WHERE traces.id IN (SELECT value FROM json_each(${ids}))
					`
				// The operation starts when its root did.
				yield* sql`
						UPDATE traces SET start = root.start,
							early = (SELECT min(start) FROM spans WHERE trace = traces.id AND start < root.start),
							resource = root.resource, name = root.name,
							waits = coalesce(root.attributes ->> '$."rpc.stream"' = 1, 0)
								OR EXISTS (SELECT 1 FROM spans AS child WHERE child.trace = traces.id AND child.parent = root.span
									AND child.attributes ->> '$."rpc.stream"' = 1
									AND root.attributes ->> '$."rpc.method"' != ''
									AND child.attributes ->> '$."rpc.method"' = root.attributes ->> '$."rpc.method"')
						FROM spans AS root WHERE root.trace = traces.id AND root.span = traces.root
						AND traces.id IN (SELECT value FROM json_each(${ids}))
					`
				// It lasts until the work under way when its root ended is done: a stream it started, with all under it, and what else came later go on without it. One that waits lasts until its latest span ends.
				yield* sql`
						UPDATE traces SET duration = max(done.at - traces.start, 0) FROM (
							SELECT traces.id, CASE WHEN traces.waits THEN
								(SELECT start + coalesce(duration, 0) FROM spans WHERE trace = traces.id
									ORDER BY start + coalesce(duration, 0) DESC LIMIT 1)
								ELSE (SELECT max(work.start + coalesce(work.duration, 0)) FROM spans AS work WHERE work.trace = traces.id
									AND work.start <= root.start + coalesce(root.duration, 0) AND (work.id = root.id OR NOT EXISTS (
										WITH RECURSIVE above(parent, kind) AS (
											SELECT work.parent, work.kind
											UNION SELECT up.parent, up.kind FROM above JOIN spans AS up ON up.trace = work.trace AND up.span = above.parent
										) SELECT 1 FROM above WHERE kind = 1)))
								END AS at
							FROM traces JOIN spans AS root ON root.trace = traces.id AND root.span = traces.root
							WHERE traces.id IN (SELECT value FROM json_each(${ids}))
						) AS done WHERE traces.id = done.id
					`
				yield* sql`
						UPDATE spans SET kind = 1 WHERE kind = 0
						AND (trace, span) IN (SELECT id, root FROM traces WHERE waits AND id IN (SELECT value FROM json_each(${ids})))
					`
				yield* markQuarters(ids)
			}
			// An accepted span's links replace those it had.
			yield* sql`
					DELETE FROM ${sql(StoredSpanLink.table)} WHERE (trace, span) IN (
						SELECT traces.id, spans.span FROM json_each(${batch}, '$.spans') AS arriving
						JOIN traces ON traces.traceId = unhex(arriving.value ->> 'traceId')
						JOIN spans ON spans.trace = traces.id AND spans.span = unhex(arriving.value ->> 'spanId')
						WHERE ${batch} ->> 'identified' OR NOT spans.identified
					)
				`
			yield* sql`
					INSERT INTO span_links (trace, span, linkedTrace, linkedSpan)
					SELECT
						traces.id, unhex(arriving.value ->> 'spanId'), unhex(arriving.value ->> 'linkedTraceId'),
						unhex(arriving.value ->> 'linkedSpanId')
					FROM json_each(${batch}, '$.links') AS arriving
					JOIN traces ON traces.traceId = unhex(arriving.value ->> 'traceId')
					JOIN spans ON spans.trace = traces.id AND spans.span = unhex(arriving.value ->> 'spanId')
					WHERE (${batch} ->> 'identified' OR NOT spans.identified)
					ON CONFLICT DO NOTHING
				`
			return changed
		})
	})
	const saveLogs = SqlSchema.void({
		Request: Schema.fromJsonString(
			Schema.Struct({
				identified: Schema.Boolean,
				logs: Schema.Array(ArrivingLog),
				receivedAt: StoredTrace.fields.receivedAt
			})
		),
		execute: Effect.fnUntraced(function* (batch) {
			yield* saveResources(batch, '$.logs')
			// A log starts the trace it names when no span of it has arrived; the logs that name none share one trace for their export.
			const begun = yield* sql`
					INSERT INTO traces (traceId, resource, name, start, duration, spans, rooted, waits, receivedAt)
					SELECT
						unhex(arriving.value ->> 'traceId'), min(resources.id), '', min(arriving.value ->> 'time'), 0, 0, 0, 1,
						${batch} ->> 'receivedAt'
					FROM json_each(${batch}, '$.logs') AS arriving JOIN resources ON ${sender}
					WHERE true
					GROUP BY arriving.value ->> 'traceId'
					ON CONFLICT (traceId) DO NOTHING RETURNING id
				`
			yield* markStrangers(batch, '$.logs', begun)
			// The export's own trace is the newest without an id.
			yield* sql`
					INSERT INTO logs (trace, span, resource, time, severity, message, attributes)
					SELECT
						coalesce(
							(SELECT id FROM traces WHERE traceId = unhex(arriving.value ->> 'traceId')),
							(SELECT max(id) FROM traces WHERE traceId IS NULL)
						),
						unhex(arriving.value ->> 'spanId'), resources.id, arriving.value ->> 'time',
						arriving.value ->> 'severity', arriving.value ->> 'message', arriving.value ->> 'attributes'
					FROM json_each(${batch}, '$.logs') AS arriving JOIN resources ON ${sender}
				`
		})
	})
	// The oldest traces, before a cutoff if one is given, or of strangers alone, that one batch can go through: as many as hold its number of spans together, or the first one when it holds more. The newest trace stays until another comes: a new one takes the id after the last, and that must never be one its spans still go by.
	const findVictims = SqlSchema.findAll({
		Request: Schema.Struct({cutoff: Schema.OptionFromNullOr(StoredTrace.fields.receivedAt), strange: Schema.Boolean}),
		Result: TraceChange,
		execute: asked =>
			sql`SELECT id AS trace FROM (
				SELECT *, sum(spans) OVER earlier AS held, row_number() OVER earlier AS place FROM (
					SELECT traces.* FROM ${asked.strange ? sql`${sql(StrangeTrace.table)} AS strange CROSS JOIN traces ON traces.id = strange.trace` : sql`traces`}
					WHERE ${Option.match(Option.fromNullOr(asked.cutoff), {
						onNone: () => sql`true`,
						onSome: before => sql`receivedAt < ${before}`
					})} AND id < (SELECT max(id) FROM traces) ORDER BY ${asked.strange ? sql`id` : sql`receivedAt, id`} LIMIT 128
				) WINDOW earlier AS (ORDER BY receivedAt, id)
			) WHERE held <= ${REMOVED_SPANS} OR place = 1`
	})
	// The distinct ids in one column of deleted rows, as SQL to look in.
	function among(column: readonly unknown[]) {
		return Effect.map(
			Schema.encodeUnknownEffect(RowIds)(Array.dedupe(Array.filter(column, Predicate.isNotNull))),
			ids => sql`(SELECT value FROM json_each(${ids}))`
		)
	}
	// Deletes the senders among these that no row names any more.
	const dropSenders = Effect.fnUntraced(function* (rows: readonly SqlConnection.Row[]) {
		yield* sql`DELETE FROM resources WHERE id IN ${yield* among(Array.map(rows, Struct.get('resource')))}
			AND NOT EXISTS (SELECT 1 FROM traces WHERE resource = resources.id)
			AND NOT EXISTS (SELECT 1 FROM spans WHERE resource = resources.id)
			AND NOT EXISTS (SELECT 1 FROM logs WHERE resource = resources.id)`
	})
	// Replacements can orphan a statement too. Walk the dictionary by id, a page per turn, outside exports.
	const statementPage = SqlSchema.findOne({
		Request: Schema.Int,
		Result: Schema.Struct({last: Schema.OptionFromNullOr(Schema.Int)}),
		execute: after => sql`SELECT max(id) AS last FROM (
			SELECT id FROM statements WHERE id > ${after} ORDER BY id LIMIT ${REMOVED_SPANS}
		)`
	})
	const unused = sql`NOT EXISTS (SELECT 1 FROM spans WHERE statement = statements.id)`
	// Deletes the spans of traces that are gone, a bounded number at a time, as one trace can hold a hundred thousand, with the senders and statements only they named; whether there were any.
	const dropSpans = Effect.fnUntraced(function* () {
		const gone = yield* sql`DELETE FROM ${sql(StoredSpan.table)} WHERE id IN (
			SELECT spans.id FROM dropped_traces CROSS JOIN spans ON spans.trace = dropped_traces.trace LIMIT ${REMOVED_SPANS}
		) RETURNING resource, statement`
		if (Array.isReadonlyArrayEmpty(gone)) return false
		yield* dropSenders(gone)
		yield* sql`DELETE FROM statements WHERE id IN ${yield* among(Array.map(gone, Struct.get('statement')))}
			AND ${unused}`
		yield* sql`DELETE FROM ${sql(DroppedTrace.table)} WHERE NOT EXISTS (SELECT 1 FROM spans WHERE trace = dropped_traces.trace)`
		return true
	})

	const changes = SqlSchema.findOne({
		Request: Schema.Void,
		Result: Schema.Struct({count: Schema.Int}),
		execute: () => sql`SELECT total_changes() AS count`
	})
	return {
		// Deletes the oldest traces, from before a cutoff or only strangers' if asked, with their logs and links, then the first of their spans. Whatever spans are left belong to no trace: no page shows them, no late span joins them, and `dropSpans` goes on with them; whether there were any.
		deleteTraces: Effect.fnUntraced(function* (which: Parameters<typeof findVictims>[0]) {
			const rows = yield* findVictims(which)
			if (Array.isReadonlyArrayEmpty(rows)) return false
			const victims = sql`(SELECT value FROM json_each(${yield* encodeIds(Array.map(rows, Struct.get('trace')))}))`
			yield* sql`INSERT INTO ${sql(DroppedTrace.table)} SELECT DISTINCT trace FROM spans WHERE trace IN ${victims}`
			yield* sql`DELETE FROM ${sql(StoredSpanLink.table)} WHERE trace IN ${victims}`
			yield* sql`DELETE FROM ${sql(StrangeTrace.table)} WHERE trace IN ${victims}`
			const logs = yield* sql`DELETE FROM ${sql(StoredLog.table)} WHERE trace IN ${victims} RETURNING resource`
			const traces = yield* sql`DELETE FROM ${sql(StoredTrace.table)} WHERE id IN ${victims} RETURNING resource`
			yield* dropSpans()
			yield* dropSenders([...logs, ...traces])
			return true
		}),
		dropSpans,
		// A log or a client span alone says nothing about whether the server work was kept.
		kept: SqlSchema.findAll({
			Request: TraceIds,
			Result: Schema.Struct({id: TraceId}),
			execute: ids => sql`SELECT value AS id FROM json_each(${ids}) JOIN traces ON traces.traceId = unhex(value)
				WHERE EXISTS (SELECT 1 FROM spans JOIN resources ON resources.id = spans.resource
					WHERE spans.trace = traces.id AND (resources.runtime = 'server' OR resources.service GLOB '*-server'))`
		}),
		mergeLogs: Effect.fnUntraced(function* (pages: number) {
			const before = yield* changes()
			yield* sql`INSERT INTO log_search (log_search, rank) VALUES ('merge', ${pages})`
			return (yield* changes()).count - before.count > 1
		}, sql.withTransaction),
		retainedSize: SqlSchema.findOne({
			Request: Schema.Void,
			Result: Schema.Struct({bytes: Schema.Finite, traces: Schema.BooleanFromBit}),
			execute: () => sql`SELECT
				(SELECT page_size FROM pragma_page_size) *
				((SELECT page_count FROM pragma_page_count) - (SELECT freelist_count FROM pragma_freelist_count)) AS bytes,
				(SELECT count(*) FROM (SELECT 1 FROM traces LIMIT 2)) > 1 AS traces`
		}),
		saveExport,
		saveLogs,
		sweep: Effect.fnUntraced(function* (after: number) {
			const page = yield* statementPage(after)
			if (Option.isSome(page.last)) {
				yield* sql`DELETE FROM statements WHERE id > ${after} AND id <= ${page.last.value} AND ${unused}`
			}
			return page.last
		})
	}
}
