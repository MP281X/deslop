import {Array, Effect, Filter, Function, HashMap, Number, Option, Schema, Struct, Tuple, pipe} from 'effect'

import type {SqlClient, Statement} from 'effect/sql'
import {SqlSchema} from 'effect/sql'

import {APP_NAMES} from '@deslop/components/apps'
import {IDENTIFY_PATH} from '@deslop/runtime/shared/auth'
import {MCP_PATH, RUNTIME_PATH} from '@deslop/runtime/shared/schema'

import {metricStorage} from './metric-storage.ts'
import {serviceRuns} from './service-runs.ts'

import {
	DroppedTrace,
	LOG_LEVELS,
	Log,
	Recovery,
	Span,
	SpanLink,
	StoredLog,
	StoredResource,
	StoredSpan,
	StoredSpanLink,
	StoredStatement,
	StoredTrace,
	Trace,
	TraceId
} from '#telemetry/contract.ts'
import {appOf, arrivingSender, effectiveRuntime} from '#telemetry/senders.ts'
import {RECOVERY_PASSES} from '#telemetry/shared.ts'

// What an MCP client asks before it uses a tool. A method not listed here counts as a request.
const MCP_LISTINGS = [
	'initialize',
	'notifications/cancelled',
	'notifications/initialized',
	'ping',
	'prompts/list',
	'resources/list',
	'resources/templates/list',
	'server/discover',
	'tools/list'
]

// How many spans one batch deletes, so it gives the database back within a few milliseconds.
export const REMOVED_SPANS = 512

// The requests one app sends another by itself: which release answers, and who a caller is.
const HANDSHAKES = [`GET ${RUNTIME_PATH}`, `POST ${IDENTIFY_PATH}`]
export type TraceChange = typeof TraceChange.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- A SQL row read once in place.
export const TraceChange = Schema.Struct({trace: Schema.Int})
export type Endpoint = typeof Endpoint.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- A SQL row read once in place.
export const Endpoint = Schema.Struct({...TraceChange.fields, endpoint: TraceId})

export type Recoveries = typeof Recoveries.Type
export const Recoveries = Schema.fromJsonString(Schema.Array(Recovery))

export type IdList = typeof IdList.Type
export const IdList = Schema.fromJsonString(Schema.Array(Schema.Int))

export type Judged = typeof Judged.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- A SQL row read once in place.
export const Judged = Schema.Struct({
	...TraceChange.fields,
	failed: Schema.BooleanFromBit,
	name: Schema.String,
	routine: Schema.BooleanFromBit,
	service: Schema.String
})

// Counts a trace among the first passes of its route after a failure, which stay with it, as they say the route recovered.
function countPass(owed: HashMap.HashMap<string, Recovery>, row: Judged) {
	const route = Recovery.route(row)
	const passes = pipe(
		owed,
		HashMap.get(route),
		Option.match({onNone: Function.constant(0), onSome: Struct.get('passes')})
	)
	const counted = row.failed || passes > 0
	const next = Recovery.make({
		...Struct.pick(row, ['name', 'service']),
		passes: row.failed ? RECOVERY_PASSES : Number.decrement(passes)
	})
	return Tuple.make(counted ? HashMap.set(owed, route, next) : owed, {...row, counted})
}

function decodeChanges(rows: unknown) {
	return Schema.decodeUnknownEffect(Schema.Array(TraceChange))(rows)
}

function decodeSpans(rows: unknown) {
	return Schema.decodeUnknownEffect(
		Schema.Array(Schema.Struct({resource: Schema.Int, statement: Schema.OptionFromNullOr(Schema.Int)}))
	)(rows)
}

function decodeEndpoints(rows: unknown) {
	return Schema.decodeUnknownEffect(Schema.Array(Endpoint))(rows)
}

function encodeIds(rows: readonly number[]) {
	return Schema.encodeEffect(IdList)(rows)
}

export function ingestionStore(sql: SqlClient.SqlClient) {
	const namesOf = SqlSchema.findAll({
		Request: Schema.fromJsonString(Schema.Array(Schema.Int)),
		Result: Schema.Struct({id: TraceId}),
		execute: ids => sql`
			SELECT lower(hex(traceId)) AS id FROM traces
			WHERE traceId IS NOT NULL AND id IN (SELECT value FROM json_each(${ids}))
		`
	})
	const changesOf = Effect.fnUntraced(function* (rows: readonly TraceChange[], links: readonly Endpoint[] = []) {
		const internal = pipe([...rows, ...links], Array.map(Struct.get('trace')), Array.dedupe)
		if (Array.isReadonlyArrayEmpty(internal)) return {changed: false, ids: []}
		return {
			changed: true,
			ids: Array.dedupe([
				...Array.map(yield* namesOf(internal), Struct.get('id')),
				...Array.map(links, Struct.get('endpoint'))
			])
		}
	})

	// The distinct senders a batch names at this JSON path, added when new; UNIQUE keeps NULLs apart, so the index compares markers for an absent run or version. Only our apps' senders are stored: another program exporting to the receiver is dropped here, before anything joins it.
	function saveResources(batch: string, path: string) {
		const service = sql`value ->> 'service'`
		return sql`
			INSERT INTO ${sql(StoredResource.table)} (service, runtime, run, version)
			SELECT DISTINCT ${service}, value ->> 'runtime', value ->> 'run', value ->> 'version'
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
			WHEN ${attributes} ->> '$."machine.invoke.kind"' = 'Timer' THEN 2
			WHEN ${name} = (${attributes} ->> '$."http.request.method"') || ' (no route)' THEN 3
			ELSE 0
		END`
	}
	// Batch upsert the export, then refresh only its traces through indexed boundary, root and failure lookups.
	const saveExport = SqlSchema.findOne({
		Request: Schema.fromJsonString(
			Schema.Struct({
				identified: Schema.Boolean,
				links: Schema.Array(SpanLink),
				receivedAt: Trace.fields.receivedAt,
				spans: Schema.Array(Span)
			})
		),
		Result: Schema.Struct({changed: Schema.Boolean, ids: Schema.Array(TraceId)}),
		execute: Effect.fnUntraced(function* (batch) {
			yield* saveResources(batch, '$.spans')
			yield* sql`
					INSERT INTO ${sql(StoredStatement.table)} (text)
					SELECT DISTINCT ${arrivingAttributes} ->> '$."db.query.text"' FROM json_each(${batch}, '$.spans') AS arriving
					WHERE json_type(${arrivingAttributes}, '$."db.query.text"') = 'text'
					ON CONFLICT DO NOTHING
				`
			// A trace keeps the time its first span or log arrived.
			yield* sql`
					INSERT INTO traces (traceId, resource, name, start, duration, spans, rooted, waits, receivedAt, end)
					SELECT
						unhex(arriving.value ->> 'traceId'), min(resources.id), '', min(arriving.value ->> 'start'), 0, 0, 0, 1,
						${batch} ->> 'receivedAt', min(arriving.value ->> 'start')
					FROM json_each(${batch}, '$.spans') AS arriving JOIN resources ON ${sender}
					WHERE true
					GROUP BY arriving.value ->> 'traceId'
					ON CONFLICT (traceId) DO NOTHING
				`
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
			const changed = yield* decodeChanges(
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
						start = excluded.start, duration = excluded.duration, status = excluded.status, error = excluded.error,
						exception = excluded.exception, statement = excluded.statement, attributes = excluded.attributes,
						identified = excluded.identified
					WHERE (excluded.identified OR NOT spans.identified)
					-- A retry that changes nothing leaves the row and its search entry alone.
					AND (spans.parent, spans.resource, spans.name, spans.start, spans.duration, spans.status,
						spans.error, spans.exception, spans.statement, spans.attributes, spans.identified)
					IS NOT (excluded.parent, excluded.resource, excluded.name, excluded.start, excluded.duration,
						excluded.status, excluded.error, excluded.exception, excluded.statement, excluded.attributes, excluded.identified)
					RETURNING trace
				`
			)
			if (Array.isReadonlyArrayNonEmpty(changed)) {
				const ids = yield* encodeIds(pipe(changed, Array.map(Struct.get('trace')), Array.dedupe))
				// Indexed boundary and candidate lookups touch only changed traces, never decode their stored spans. A span sent without a parent outranks one whose parent hasn't arrived, so a late real root still names the trace.
				yield* sql`
						UPDATE traces SET
							end = (SELECT start + coalesce(duration, 0) FROM spans WHERE trace = traces.id
								ORDER BY start + coalesce(duration, 0) DESC LIMIT 1),
							root = coalesce((SELECT candidate.span FROM spans AS candidate WHERE candidate.trace = traces.id
								AND NOT EXISTS (SELECT 1 FROM spans AS parent WHERE parent.trace = traces.id AND parent.span = candidate.parent)
								ORDER BY candidate.parent IS NOT NULL, candidate.start, candidate.id LIMIT 1),
								(SELECT span FROM spans WHERE trace = traces.id ORDER BY start, id LIMIT 1)),
							broken = (SELECT candidate.span FROM spans AS candidate WHERE candidate.trace = traces.id AND candidate.status = 1
								AND NOT EXISTS (SELECT 1 FROM spans AS child WHERE child.trace = traces.id AND child.parent = candidate.span AND child.status = 1)
								ORDER BY candidate.start, candidate.id LIMIT 1),
							rooted = EXISTS (SELECT 1 FROM spans WHERE trace = traces.id AND parent IS NULL)
						WHERE traces.id IN (SELECT value FROM json_each(${ids}))
					`
				// The operation starts when its root did and lasts until its latest span ends, so a child on a clock behind the root's widens only the drawn envelope.
				yield* sql`
						UPDATE traces SET start = root.start, duration = max(traces.end - root.start, 0),
							resource = root.resource, name = root.name,
							waits = coalesce(root.attributes ->> '$."rpc.stream"' = 1, 0)
								OR coalesce(substr(root.name, 1, 14) = 'Machine.invoke' AND root.attributes ->> '$."machine.invoke.kind"' = 'Timer', 0)
								OR EXISTS (SELECT 1 FROM spans AS child WHERE child.trace = traces.id AND child.parent = root.span
									AND child.attributes ->> '$."rpc.stream"' = 1
									AND root.attributes ->> '$."rpc.method"' != ''
									AND child.attributes ->> '$."rpc.method"' = root.attributes ->> '$."rpc.method"')
						FROM spans AS root WHERE root.trace = traces.id AND root.span = traces.root
						AND traces.id IN (SELECT value FROM json_each(${ids}))
					`
				// A waiting trace's root counts as a stream; once it no longer waits, or another span becomes its root, each span is its own kind again.
				yield* sql`
						UPDATE spans SET kind = derived.kind FROM (
							SELECT spans.id, CASE WHEN traces.waits AND spans.span = traces.root AND ${kindOf(sql`spans.attributes`, sql`spans.name`)} = 0
								THEN 1 ELSE ${kindOf(sql`spans.attributes`, sql`spans.name`)} END AS kind
							FROM spans JOIN traces ON traces.id = spans.trace
							WHERE traces.id IN (SELECT value FROM json_each(${ids}))
						) AS derived
						WHERE spans.id = derived.id AND spans.kind != derived.kind
					`
			}
			// Replace only the differences between the accepted span's old and incoming links.
			const removed = yield* decodeEndpoints(
				yield* sql`
					DELETE FROM ${sql(StoredSpanLink.table)} WHERE (trace, span) IN (
						SELECT traces.id, spans.span FROM json_each(${batch}, '$.spans') AS arriving
						JOIN traces ON traces.traceId = unhex(arriving.value ->> 'traceId')
						JOIN spans ON spans.trace = traces.id AND spans.span = unhex(arriving.value ->> 'spanId')
						WHERE ${batch} ->> 'identified' OR NOT spans.identified
					)
					AND NOT EXISTS (
						SELECT 1 FROM json_each(${batch}, '$.links') AS arriving
						JOIN traces ON traces.traceId = unhex(arriving.value ->> 'traceId')
						WHERE traces.id = span_links.trace AND unhex(arriving.value ->> 'spanId') = span_links.span
						AND unhex(arriving.value ->> 'linkedTraceId') = span_links.linkedTrace
						AND unhex(arriving.value ->> 'linkedSpanId') = span_links.linkedSpan
					)
					RETURNING trace, lower(hex(linkedTrace)) AS endpoint
				`
			)
			const added = yield* decodeEndpoints(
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
					RETURNING trace, lower(hex(linkedTrace)) AS endpoint
				`
			)
			return [yield* changesOf(changed, [...removed, ...added])]
		})
	})
	const saveLogs = SqlSchema.findOne({
		Request: Schema.fromJsonString(Schema.Struct({identified: Schema.Boolean, logs: Schema.Array(Log)})),
		Result: Schema.Struct({changed: Schema.Boolean, ids: Schema.Array(TraceId)}),
		execute: Effect.fnUntraced(function* (batch) {
			yield* saveResources(batch, '$.logs')
			// An identified export takes over the digests an anonymous one stored first, and makes their traces as new as itself.
			yield* sql`
					UPDATE traces SET receivedAt = (SELECT min(value ->> 'receivedAt') FROM json_each(${batch}, '$.logs'))
					WHERE ${batch} ->> 'identified' AND id IN (
						SELECT trace FROM logs WHERE NOT identified
						AND id IN (SELECT value ->> 'id' FROM json_each(${batch}, '$.logs'))
					)
				`
			const removed = yield* decodeChanges(
				yield* sql`
					DELETE FROM ${sql(StoredLog.table)} WHERE ${batch} ->> 'identified' AND NOT identified
					AND id IN (SELECT value ->> 'id' FROM json_each(${batch}, '$.logs'))
					RETURNING trace
				`
			)
			// A log starts the trace it names when no span of it has arrived; the logs that name none share one trace for their export, made only when one of them is new.
			yield* sql`
					INSERT INTO traces (traceId, resource, name, start, duration, spans, rooted, waits, receivedAt, end)
					SELECT
						unhex(arriving.value ->> 'traceId'), min(resources.id), '', min(arriving.value ->> 'time'), 0, 0, 0, 1,
						min(arriving.value ->> 'receivedAt'), min(arriving.value ->> 'time')
					FROM json_each(${batch}, '$.logs') AS arriving JOIN resources ON ${sender}
					WHERE NOT EXISTS (SELECT 1 FROM logs WHERE id = arriving.value ->> 'id')
					GROUP BY arriving.value ->> 'traceId'
					ON CONFLICT (traceId) DO NOTHING
				`
			// A retried export carries the same records, whose digests are already stored. The export's own trace is the newest without an id.
			const added = yield* decodeChanges(
				yield* sql`
					INSERT INTO logs (id, trace, span, resource, time, severity, message, attributes, identified)
					SELECT
						arriving.value ->> 'id',
						coalesce(
							(SELECT id FROM traces WHERE traceId = unhex(arriving.value ->> 'traceId')),
							(SELECT max(id) FROM traces WHERE traceId IS NULL)
						),
						unhex(arriving.value ->> 'spanId'), resources.id, arriving.value ->> 'time',
						arriving.value ->> 'severity', arriving.value ->> 'message', arriving.value ->> 'attributes',
						${batch} ->> 'identified'
					FROM json_each(${batch}, '$.logs') AS arriving JOIN resources ON ${sender}
					WHERE true
					ON CONFLICT DO NOTHING
					RETURNING trace
				`
			)
			return [yield* changesOf([...removed, ...added])]
		})
	})
	// The oldest of these traces that one batch can go through: as many as hold its number of spans together, or the first one when it holds more. The newest trace, while it holds more, stays until another comes: a new one takes the id after the last, which must not be one whose spans are still going.
	function oldest(traces: Statement.Fragment) {
		return sql`(
			SELECT * FROM (
				SELECT *, sum(spans) OVER earlier AS held, row_number() OVER earlier AS place FROM (
					SELECT * FROM ${traces} AND (spans <= ${REMOVED_SPANS} OR id < (SELECT max(id) FROM traces)) ORDER BY receivedAt, id LIMIT 128
				) WINDOW earlier AS (ORDER BY receivedAt, id)
			) WHERE held <= ${REMOVED_SPANS} OR place = 1
		)`
	}
	const findVictims = SqlSchema.findAll({
		Request: Schema.OptionFromNullOr(Trace.fields.receivedAt),
		Result: TraceChange,
		execute: cutoff =>
			sql`SELECT id AS trace FROM ${oldest(
				Option.match(Option.fromNullOr(cutoff), {
					onNone: () => sql`traces WHERE true`,
					onSome: before => sql`traces WHERE receivedAt < ${before}`
				})
			)}`
	})
	// A sender stays while a trace, span, log or metric names it.
	const deleteOrphanResources = Effect.fnUntraced(function* (ids: readonly number[]) {
		yield* sql`DELETE FROM resources
			WHERE id IN (SELECT value FROM json_each(${yield* encodeIds(ids)}))
			AND NOT EXISTS (SELECT 1 FROM traces WHERE resource = resources.id)
			AND NOT EXISTS (SELECT 1 FROM spans WHERE resource = resources.id)
			AND NOT EXISTS (SELECT 1 FROM logs WHERE resource = resources.id)
			AND NOT EXISTS (SELECT 1 FROM metrics WHERE resource = resources.id)`
	})
	// A sender or statement stays while a row left names it.
	const deleteOrphans = Effect.fnUntraced(function* (rows: Effect.Success<ReturnType<typeof decodeSpans>>) {
		yield* deleteOrphanResources(Array.dedupe(Array.map(rows, Struct.get('resource'))))
		yield* sql`DELETE FROM statements
			WHERE id IN (SELECT value FROM json_each(${yield* encodeIds(Array.dedupe(Array.getSomes(Array.map(rows, Struct.get('statement')))))}))
			AND NOT EXISTS (SELECT 1 FROM spans WHERE statement = statements.id)`
	})
	// Deletes the spans of traces that are gone, a bounded number at a time, as one trace can hold a hundred thousand; whether there were any.
	const dropSpans = Effect.fnUntraced(function* () {
		const gone = yield* decodeSpans(
			yield* sql`DELETE FROM ${sql(StoredSpan.table)} WHERE id IN (
				SELECT spans.id FROM dropped_traces CROSS JOIN spans ON spans.trace = dropped_traces.trace LIMIT ${REMOVED_SPANS}
			) RETURNING resource, statement`
		)
		if (Array.isReadonlyArrayEmpty(gone)) return false
		yield* sql`DELETE FROM ${sql(DroppedTrace.table)} WHERE NOT EXISTS (SELECT 1 FROM spans WHERE trace = dropped_traces.trace)`
		yield* deleteOrphans(gone)
		return true
	})
	// Deletes these traces with their logs and links, then the first of their spans. Whatever spans are left belong to no trace: no page shows them, no late span joins them, and `dropSpans` goes on with them.
	const removeTraces = Effect.fnUntraced(function* (rows: readonly TraceChange[]) {
		if (Array.isReadonlyArrayEmpty(rows)) return {changed: false, ids: []}
		const victims = sql`(SELECT value FROM json_each(${yield* encodeIds(Array.map(rows, Struct.get('trace')))}))`
		const keys = yield* changesOf(
			rows,
			yield* decodeEndpoints(
				yield* sql`
			SELECT trace, lower(hex(linkedTrace)) AS endpoint FROM span_links WHERE trace IN ${victims}
			UNION
			SELECT span_links.trace, lower(hex(target.traceId)) AS endpoint FROM traces AS target
			JOIN span_links ON span_links.linkedTrace = target.traceId WHERE target.id IN ${victims}
		`
			)
		)
		const named = yield* decodeSpans(
			yield* sql`
			SELECT resource, NULL AS statement FROM traces WHERE id IN ${victims}
			UNION SELECT resource, NULL FROM logs WHERE trace IN ${victims}
		`
		)
		yield* sql`INSERT INTO ${sql(DroppedTrace.table)} SELECT DISTINCT trace FROM spans WHERE trace IN ${victims}`
		yield* sql`DELETE FROM ${sql(StoredSpanLink.table)} WHERE trace IN ${victims}`
		yield* sql`DELETE FROM ${sql(StoredLog.table)} WHERE trace IN ${victims}`
		yield* sql`DELETE FROM ${sql(StoredTrace.table)} WHERE id IN ${victims}`
		yield* dropSpans()
		yield* deleteOrphans(named)
		return keys
	})
	const deleteTraces = Effect.fnUntraced(function* (cutoff: Option.Option<Trace['receivedAt']>) {
		return yield* removeTraces(yield* findVictims(cutoff))
	})
	// The oldest traces not judged yet, and whether each is routine: a server's own pass or a handshake between programs, answered, with no step that failed, was refused, stopped or never ended, and no warning. A request, a subscription and what one of them started are not, nor is a trace whose first span never came or one that a link ties to another.
	const findUnjudged = SqlSchema.findAll({
		Request: Trace.fields.receivedAt,
		Result: Judged,
		execute: cutoff => sql`
			SELECT traces.id AS trace, traces.name, resources.service, traces.broken IS NOT NULL AS failed, coalesce(
				traces.broken IS NULL AND NOT traces.waits AND ${effectiveRuntime(sql, sql`resources.service`, sql`resources.runtime`)} = 'server'
				AND CASE
					WHEN traces.name IN ${sql.in(HANDSHAKES)} THEN root.attributes ->> '$."http.response.status_code"' IS NOT NULL
					WHEN root.attributes ->> '$."http.route"' = ${MCP_PATH} THEN root.attributes ->> '$."http.response.status_code"' IS NOT NULL AND NOT EXISTS (
						SELECT 1 FROM spans WHERE trace = traces.id AND attributes ->> '$."mcp.method.name"' NOT IN ${sql.in(MCP_LISTINGS)}
					)
					ELSE traces.rooted AND root.attributes ->> '$."http.request.method"' IS NULL
						AND root.attributes ->> '$."rpc.method"' IS NULL AND root.attributes ->> '$."mcp.method.name"' IS NULL
				END
				AND NOT EXISTS (SELECT 1 FROM span_links WHERE trace = traces.id)
				AND NOT EXISTS (SELECT 1 FROM span_links WHERE linkedTrace = traces.traceId)
				AND NOT EXISTS (
					SELECT 1 FROM spans WHERE trace = traces.id AND (
						status != 0 OR duration IS NULL OR attributes ->> '$."effect.fiber.interrupted"'
						OR attributes ->> '$."error.type"' IS NOT NULL OR attributes ->> '$."http.response.status_code"' >= 400
					)
				)
				AND NOT EXISTS (SELECT 1 FROM logs WHERE trace = traces.id AND severity >= ${LOG_LEVELS.warn}), 0) AS routine
			FROM ${oldest(sql`traces INDEXED BY traces_unjudged WHERE NOT judged AND receivedAt < ${cutoff}`)} AS traces
			JOIN resources ON resources.id = traces.resource
			LEFT JOIN spans AS root ON root.trace = traces.id AND root.span = traces.root
			ORDER BY traces.receivedAt, traces.id`
	})
	const listRecoveries = SqlSchema.findAll({
		Request: Schema.Void,
		Result: Recovery,
		execute: () => sql`SELECT service, name, passes FROM ${sql(Recovery.table)}`
	})
	// Drops the routine ones among the next traces to judge and marks the others kept; none once all that arrived before `cutoff` are judged.
	const dropRoutine = Effect.fnUntraced(function* (cutoff: Trace['receivedAt']) {
		const [recoveries, rows] = Array.mapAccum(
			yield* findUnjudged(cutoff),
			HashMap.fromIterable(Array.map(yield* listRecoveries(), row => Tuple.make(Recovery.route(row), row))),
			countPass
		)
		if (Array.some(rows, Struct.get('counted'))) {
			const owed = pipe(
				recoveries,
				HashMap.values,
				Array.fromIterable,
				Array.filter(row => row.passes > 0)
			)
			yield* sql`DELETE FROM ${sql(Recovery.table)}`
			yield* sql`INSERT INTO ${sql(Recovery.table)} (service, name, passes)
				SELECT value ->> 'service', value ->> 'name', value ->> 'passes'
				FROM json_each(${yield* Schema.encodeEffect(Recoveries)(owed)})`
		}
		const [routine, kept] = Array.partition(
			rows,
			Filter.fromPredicate(row => row.routine && !row.counted)
		)
		if (Array.isReadonlyArrayNonEmpty(kept)) {
			yield* sql`UPDATE traces SET judged = 1
				WHERE id IN (SELECT value FROM json_each(${yield* encodeIds(Array.map(kept, Struct.get('trace')))}))`
		}
		return {...(yield* removeTraces(routine)), judged: rows.length}
	})
	const retainedSize = SqlSchema.findOne({
		Request: Schema.Void,
		Result: Schema.Struct({bytes: Schema.Finite, metrics: Schema.BooleanFromBit, traces: Schema.BooleanFromBit}),
		execute: () => sql`SELECT
			(SELECT page_size FROM pragma_page_size) *
			((SELECT page_count FROM pragma_page_count) - (SELECT freelist_count FROM pragma_freelist_count)) AS bytes,
			EXISTS (SELECT 1 FROM metric_points) AS metrics,
			(SELECT count(*) FROM (SELECT 1 FROM traces LIMIT 2)) > 1 AS traces`
	})
	// Pick the newest real sender per app and side; only its run and release contribute to that row.

	return {
		deleteTraces,
		dropRoutine,
		dropSpans,
		listRuns: serviceRuns(sql),
		retainedSize,
		saveExport,
		saveLogs,
		...metricStorage(sql, saveResources, deleteOrphanResources)
	}
}
