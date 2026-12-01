import {Array, Effect, Filter, Option, Schema, pipe} from 'effect'

import type {SqlClient, Statement} from 'effect/sql'
import {SqlSchema} from 'effect/sql'

import {ServiceRun} from './contract.ts'

import {
	AppName,
	Log,
	ServiceName,
	Span,
	SpanLink,
	StoredLog,
	StoredResource,
	StoredSpan,
	StoredSpanLink,
	StoredStatement,
	StoredTrace,
	Trace,
	TraceId,
	appName
} from '#telemetry/contract.ts'
import {effectiveRuntime} from '#telemetry/senders.ts'

type TraceChange = typeof TraceChange.Type
const TraceChange = Schema.Struct({trace: Schema.Int})
type Endpoint = typeof Endpoint.Type
const Endpoint = Schema.Struct({...TraceChange.fields, endpoint: TraceId})

type IdList = typeof IdList.Type
const IdList = Schema.fromJsonString(Schema.Array(Schema.Int))

function decodeChanges(rows: unknown) {
	return Schema.decodeUnknownEffect(Schema.Array(TraceChange))(rows)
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
		const internal = pipe(
			[...rows, ...links],
			Array.map(row => row.trace),
			Array.dedupe
		)
		if (Array.isReadonlyArrayEmpty(internal)) return {changed: false, ids: []}
		return {
			changed: true,
			ids: Array.dedupe([
				...Array.map(yield* namesOf(internal), row => row.id),
				...Array.map(links, row => row.endpoint)
			])
		}
	})

	// The distinct senders a batch names at this JSON path, added when new; UNIQUE keeps NULLs apart, so the index compares markers for an absent run or version.
	function saveResources(batch: string, path: string) {
		return sql`
			INSERT INTO ${sql(StoredResource.table)} (service, runtime, run, version)
			SELECT DISTINCT value ->> 'service', value ->> 'runtime', value ->> 'run', value ->> 'version'
			FROM json_each(${batch}, ${path})
			WHERE true
			ON CONFLICT DO NOTHING
		`
	}
	// The stored sender an arriving row names; an absent run or release matches only another absence.
	const arrivingSender = sql`
		resources.service = arriving.value ->> 'service' AND resources.runtime = arriving.value ->> 'runtime'
		AND resources.run IS arriving.value ->> 'run' AND resources.version IS arriving.value ->> 'version'
	`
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
		execute: batch =>
			Effect.gen(function* () {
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
					FROM json_each(${batch}, '$.spans') AS arriving JOIN resources ON ${arrivingSender}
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
				// Replace retried spans except a late CI start after completion, and an identified span by an anonymous export; strip the listed attributes and intern SQL statements.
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
					JOIN resources ON ${arrivingSender}
					LEFT JOIN statements ON statements.text = ${arrivingAttributes} ->> '$."db.query.text"'
					WHERE true
					ON CONFLICT (trace, span) DO UPDATE SET
						parent = excluded.parent, resource = excluded.resource, name = excluded.name, kind = excluded.kind,
						start = excluded.start, duration = excluded.duration, status = excluded.status, error = excluded.error,
						exception = excluded.exception, statement = excluded.statement, attributes = excluded.attributes,
						identified = excluded.identified
					WHERE NOT (excluded.duration IS NULL AND spans.duration IS NOT NULL
						AND (SELECT runtime FROM resources WHERE id = excluded.resource) = 'ci')
					AND (excluded.identified OR NOT spans.identified)
					-- A retry that changes nothing leaves the row and its search entry alone.
					AND (spans.parent, spans.resource, spans.name, spans.start, spans.duration, spans.status,
						spans.error, spans.exception, spans.statement, spans.attributes, spans.identified)
					IS NOT (excluded.parent, excluded.resource, excluded.name, excluded.start, excluded.duration,
						excluded.status, excluded.error, excluded.exception, excluded.statement, excluded.attributes, excluded.identified)
					RETURNING trace
				`
				)
				if (Array.isReadonlyArrayNonEmpty(changed)) {
					const ids = yield* encodeIds(
						pipe(
							changed,
							Array.map(row => row.trace),
							Array.dedupe
						)
					)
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
							label = CASE WHEN json_type(root.attributes, '$."trace.label"') = 'text' THEN root.attributes ->> '$."trace.label"' END,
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
				// A late CI start leaves the completed span as it was, so its links stay too.
				const kept = sql`(
					SELECT traces.id, unhex(late.value ->> 'spanId') FROM json_each(${batch}, '$.spans') AS late
					JOIN traces ON traces.traceId = unhex(late.value ->> 'traceId')
					JOIN spans ON spans.trace = traces.id AND spans.span = unhex(late.value ->> 'spanId')
					WHERE late.value ->> 'duration' IS NULL AND late.value ->> 'runtime' = 'ci' AND spans.duration IS NOT NULL
				)`
				// Replace only the differences between the accepted span's old and incoming links.
				const removed = yield* decodeEndpoints(
					yield* sql`
					DELETE FROM ${sql(StoredSpanLink.table)} WHERE (trace, span) IN (
						SELECT traces.id, spans.span FROM json_each(${batch}, '$.spans') AS arriving
						JOIN traces ON traces.traceId = unhex(arriving.value ->> 'traceId')
						JOIN spans ON spans.trace = traces.id AND spans.span = unhex(arriving.value ->> 'spanId')
						WHERE ${batch} ->> 'identified' OR NOT spans.identified
					) AND (trace, span) NOT IN ${kept}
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
						AND (traces.id, unhex(arriving.value ->> 'spanId')) NOT IN ${kept}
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
		execute: batch =>
			Effect.gen(function* () {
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
					FROM json_each(${batch}, '$.logs') AS arriving JOIN resources ON ${arrivingSender}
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
					FROM json_each(${batch}, '$.logs') AS arriving JOIN resources ON ${arrivingSender}
					WHERE true
					ON CONFLICT DO NOTHING
					RETURNING trace
				`
				)
				return [yield* changesOf([...removed, ...added])]
			})
	})
	// The same victim batch supplies every dependent delete and the keys its readers are watching.
	const findVictims = SqlSchema.findAll({
		Request: Schema.OptionFromNullOr(Trace.fields.receivedAt),
		Result: TraceChange,
		execute: cutoff => sql`SELECT id AS trace FROM traces
			${Option.match(Option.fromNullOr(cutoff), {
				onNone: () => sql``,
				onSome: before => sql`WHERE receivedAt < ${before}`
			})}
			ORDER BY receivedAt, id LIMIT 128`
	})
	const deleteTraces = Effect.fnUntraced(function* (cutoff: Option.Option<Trace['receivedAt']>) {
		const rows = yield* findVictims(cutoff)
		if (Array.isReadonlyArrayEmpty(rows)) return {changed: false, ids: []}
		const victims = sql`(SELECT value FROM json_each(${yield* encodeIds(Array.map(rows, row => row.trace))}))`
		const links = yield* decodeEndpoints(
			yield* sql`
			SELECT trace, lower(hex(linkedTrace)) AS endpoint FROM span_links WHERE trace IN ${victims}
			UNION
			SELECT span_links.trace, lower(hex(target.traceId)) AS endpoint FROM traces AS target
			JOIN span_links ON span_links.linkedTrace = target.traceId WHERE target.id IN ${victims}
		`
		)
		const keys = yield* changesOf(rows, links)
		const candidates = yield* Schema.decodeUnknownEffect(
			Schema.Array(Schema.Struct({id: Schema.Int, statement: Schema.BooleanFromBit}))
		)(
			yield* sql`
			SELECT resource AS id, 0 AS statement FROM traces WHERE id IN ${victims}
			UNION SELECT resource, 0 FROM spans WHERE trace IN ${victims}
			UNION SELECT resource, 0 FROM logs WHERE trace IN ${victims}
			UNION SELECT statement, 1 FROM spans WHERE trace IN ${victims} AND statement IS NOT NULL
		`
		)
		yield* sql`DELETE FROM ${sql(StoredSpanLink.table)} WHERE trace IN ${victims}`
		yield* sql`DELETE FROM ${sql(StoredLog.table)} WHERE trace IN ${victims}`
		yield* sql`DELETE FROM ${sql(StoredSpan.table)} WHERE trace IN ${victims}`
		yield* sql`DELETE FROM ${sql(StoredTrace.table)} WHERE id IN ${victims}`
		const [resources, statements] = Array.partition(
			candidates,
			Filter.fromPredicate(row => !row.statement)
		)
		yield* sql`DELETE FROM resources
			WHERE id IN (SELECT value FROM json_each(${yield* encodeIds(Array.map(resources, row => row.id))}))
			AND NOT EXISTS (SELECT 1 FROM traces WHERE resource = resources.id)
			AND NOT EXISTS (SELECT 1 FROM spans WHERE resource = resources.id)
			AND NOT EXISTS (SELECT 1 FROM logs WHERE resource = resources.id)`
		yield* sql`DELETE FROM statements
			WHERE id IN (SELECT value FROM json_each(${yield* encodeIds(Array.map(statements, row => row.id))}))
			AND id NOT IN (SELECT statement FROM spans WHERE statement IS NOT NULL)`
		return keys
	})
	const retainedSize = SqlSchema.findOne({
		Request: Schema.Void,
		Result: Schema.Struct({bytes: Schema.Finite, traces: Schema.BooleanFromBit}),
		execute: () => sql`SELECT
			(SELECT page_size FROM pragma_page_size) *
			((SELECT page_count FROM pragma_page_count) - (SELECT freelist_count FROM pragma_freelist_count)) AS bytes,
			EXISTS (SELECT 1 FROM traces) AS traces`
	})
	// Pick the newest real sender per app and side; only its run and release contribute to that row.
	const listRuns = SqlSchema.findAll({
		Request: Schema.OptionFromNullOr(AppName),
		Result: ServiceRun,
		execute: app => {
			const service = sql`resources.service`
			const packageName = sql`CASE WHEN substr(${service}, 1, 8) = '@deslop/' THEN substr(${service}, 9) ELSE ${service} END`
			const canonical = sql`CASE
				WHEN (${packageName}) GLOB '*-server' OR (${packageName}) GLOB '*-client' THEN substr((${packageName}), 1, length((${packageName})) - 7)
				WHEN (${packageName}) GLOB '*-ios' THEN substr((${packageName}), 1, length((${packageName})) - 4)
				ELSE (${packageName}) END`
			const where = Option.match(Option.fromNullOr(app), {
				onNone: () => sql`true`,
				onSome: name =>
					sql`resources.service IN ${sql.in(
						pipe(
							['', '-server', '-client', '-ios'],
							Array.flatMap(suffix => [`${name}${suffix}`, `@deslop/${name}${suffix}`]),
							Array.filter(raw => appName(ServiceName.make(raw)) === name)
						)
					)}`
			})
			return sql`
				WITH recent AS MATERIALIZED (
					SELECT resources.*, ${canonical} AS app,
						${effectiveRuntime(sql, service, sql`resources.runtime`)} AS side,
						(SELECT max(start) FROM spans WHERE resource = resources.id) AS lastSpan,
						(SELECT max(time) FROM logs WHERE resource = resources.id) AS lastLog
					FROM resources WHERE ${where}
				), heard AS MATERIALIZED (
					SELECT *, max(coalesce(lastSpan, lastLog), coalesce(lastLog, lastSpan)) AS lastEvent
					FROM recent WHERE lastSpan IS NOT NULL OR lastLog IS NOT NULL
				), ranked AS (
					SELECT *, row_number() OVER (PARTITION BY app, side ORDER BY lastEvent DESC, run DESC, id) AS place
					FROM heard
				)
				SELECT winner.service, winner.side AS runtime, winner.run, winner.version, winner.lastEvent,
					sum((SELECT count(*) FROM spans WHERE resource = sender.id)
						+ (SELECT count(*) FROM logs WHERE resource = sender.id)) AS entries
				FROM ranked AS winner JOIN heard AS sender
					ON sender.app = winner.app AND sender.side = winner.side
					AND sender.run IS winner.run AND sender.version IS winner.version
				WHERE winner.place = 1 GROUP BY winner.id
				ORDER BY winner.app, winner.side
			`
		}
	})

	return {deleteTraces, listRuns, retainedSize, saveExport, saveLogs}
}
