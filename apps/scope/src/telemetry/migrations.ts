import {Array, Effect, Record, Schema} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

import {interned} from './interned.ts'

import {MetricAttributes} from '#metrics/contract.ts'

// The tables Telemetry owns, made and changed at start in one transaction; one statement per `sql` call, since SQLite runs only the first statement of a string.
export const migrations = {
	'0001_telemetry': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`
				CREATE TABLE traces (
					id TEXT PRIMARY KEY,
					root TEXT NOT NULL,
					start REAL NOT NULL,
					duration REAL NOT NULL,
					broken TEXT,
					rooted INTEGER NOT NULL,
					waits INTEGER NOT NULL,
					receivedAt INTEGER NOT NULL
				) STRICT
			`
		yield* sql`CREATE INDEX traces_by_start ON traces (start)`
		yield* sql`CREATE INDEX traces_by_received ON traces (receivedAt)`
		// Keyed by trace first, so a trace reads as one range of the table.
		yield* sql`
				CREATE TABLE spans (
					traceId TEXT NOT NULL REFERENCES traces (id) ON DELETE CASCADE,
					spanId TEXT NOT NULL,
					parentSpanId TEXT,
					name TEXT NOT NULL,
					service TEXT NOT NULL,
					runtime TEXT NOT NULL,
					run INTEGER,
					version TEXT,
					start REAL NOT NULL,
					duration REAL,
					status TEXT NOT NULL,
					error TEXT,
					exception TEXT,
					attributes TEXT NOT NULL,
					PRIMARY KEY (traceId, spanId)
				) STRICT, WITHOUT ROWID
			`
		yield* sql`CREATE INDEX spans_by_name ON spans (name, start)`
		yield* sql`CREATE INDEX spans_by_release ON spans (service, version)`
		yield* sql`
				CREATE TABLE span_links (
					traceId TEXT NOT NULL,
					spanId TEXT NOT NULL,
					linkedTraceId TEXT NOT NULL,
					linkedSpanId TEXT NOT NULL,
					PRIMARY KEY (traceId, spanId, linkedTraceId, linkedSpanId),
					FOREIGN KEY (traceId, spanId) REFERENCES spans (traceId, spanId) ON DELETE CASCADE
				) STRICT, WITHOUT ROWID
			`
		yield* sql`CREATE INDEX span_links_by_linked ON span_links (linkedTraceId)`
		yield* sql`
				CREATE TABLE logs (
					id TEXT PRIMARY KEY,
					traceId TEXT,
					spanId TEXT,
					service TEXT NOT NULL,
					runtime TEXT NOT NULL,
					run INTEGER,
					version TEXT,
					time REAL NOT NULL,
					severity INTEGER NOT NULL,
					message TEXT NOT NULL,
					attributes TEXT NOT NULL,
					receivedAt INTEGER NOT NULL
				) STRICT
			`
		yield* sql`CREATE INDEX logs_by_time ON logs (time)`
		yield* sql`CREATE INDEX logs_by_trace ON logs (traceId)`
		yield* sql`CREATE INDEX logs_by_release ON logs (service, version)`
		yield* sql`CREATE INDEX logs_by_received ON logs (receivedAt)`
		yield* sql`CREATE TABLE releases (service TEXT PRIMARY KEY, version TEXT NOT NULL) STRICT`
	}),
	'0002_interned': interned,
	'0003_overview': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`CREATE INDEX traces_by_operation_duration ON traces (name, duration DESC, start, id) WHERE NOT waits`
		yield* sql`CREATE INDEX traces_by_operation_failure ON traces (name, start DESC, duration DESC, id) WHERE NOT waits AND broken IS NOT NULL`
	}),
	'0004_trace_facts': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`ALTER TABLE traces ADD COLUMN end REAL NOT NULL DEFAULT 0`
		yield* sql`ALTER TABLE traces ADD COLUMN root BLOB`
		yield* sql`CREATE INDEX spans_by_trace_start ON spans(trace, start, id)`
		yield* sql`CREATE INDEX spans_by_trace_end ON spans(trace, (start + coalesce(duration, 0)) DESC)`
		yield* sql`CREATE INDEX spans_by_trace_failure ON spans(trace, start, id) WHERE status = 1`
		yield* sql`CREATE INDEX spans_by_trace_parent_status ON spans(trace, parent, status)`
		yield* sql`UPDATE traces SET end = start + duration, root = (
				SELECT candidate.span FROM spans AS candidate WHERE candidate.trace = traces.id
				AND NOT EXISTS (SELECT 1 FROM spans AS parent WHERE parent.trace = traces.id AND parent.span = candidate.parent)
				ORDER BY candidate.start, candidate.id LIMIT 1
			)`
		yield* sql`CREATE TRIGGER spans_counted AFTER INSERT ON spans BEGIN
				UPDATE traces SET spans = spans + 1 WHERE id = new.trace;
			END`
	}),
	'0005_overview_newest': Effect.gen(function* () {
		yield* (yield* SqlClient.SqlClient)`CREATE INDEX traces_by_operation_start ON traces (name, start DESC, id DESC) WHERE NOT waits`
	}),
	// A trace starts when its root did, as ingestion now judges it; a child on a clock behind the root's no longer widens its latency.
	'0006_root_timing': Effect.gen(function* () {
		yield* (yield* SqlClient.SqlClient)`
				UPDATE traces SET start = root.start, duration = max(traces.end - root.start, 0)
				FROM spans AS root WHERE root.trace = traces.id AND root.span = traces.root
			`
	}),
	// Whether Gateway identified each row's sender; rows stored before it was recorded stay identified, so they show and correct as they did.
	'0007_identified_senders': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`ALTER TABLE spans ADD COLUMN identified INTEGER NOT NULL DEFAULT 1`
		yield* sql`ALTER TABLE logs ADD COLUMN identified INTEGER NOT NULL DEFAULT 1`
	}),
	'0008_trace_span_log_pages': Effect.gen(function* () {
		yield* (yield* SqlClient.SqlClient)`CREATE INDEX logs_by_trace_span_time ON logs (trace, span, time, id)`
	}),
	// GitHub Actions ingestion is gone: its log queue and migration record, and every row its webhook wrote.
	'0009_drop_ci': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`DROP TABLE IF EXISTS ci_log_fetches`
		yield* sql`DROP TABLE IF EXISTS github_actions_migrations`
		yield* sql`
				DELETE FROM span_links WHERE (trace, span) IN (
					SELECT trace, span FROM spans WHERE resource IN (SELECT id FROM resources WHERE runtime = 'ci')
				)
			`
		yield* sql`DELETE FROM logs WHERE resource IN (SELECT id FROM resources WHERE runtime = 'ci')`
		yield* sql`DELETE FROM spans WHERE resource IN (SELECT id FROM resources WHERE runtime = 'ci')`
		yield* sql`
				DELETE FROM traces WHERE resource IN (SELECT id FROM resources WHERE runtime = 'ci')
				AND NOT EXISTS (SELECT 1 FROM spans WHERE spans.trace = traces.id)
				AND NOT EXISTS (SELECT 1 FROM logs WHERE logs.trace = traces.id)
			`
		yield* sql`DELETE FROM resources WHERE runtime = 'ci'`
	}),
	// A metric series is one sender's name and label set; temporality records whether its points are delta (1) or cumulative (2).
	'0010_metrics': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`
				CREATE TABLE metrics (
					id INTEGER PRIMARY KEY NOT NULL,
					resource INTEGER NOT NULL,
					name TEXT NOT NULL,
					description TEXT NOT NULL,
					unit TEXT NOT NULL,
					kind INTEGER NOT NULL,
					monotonic INTEGER NOT NULL,
					temporality INTEGER NOT NULL,
					attributes TEXT NOT NULL,
					UNIQUE (resource, name, attributes)
				) STRICT
			`
		yield* sql`
				CREATE TABLE metric_points (
					id INTEGER PRIMARY KEY NOT NULL,
					metric INTEGER NOT NULL REFERENCES metrics (id) ON DELETE CASCADE,
					start REAL,
					time REAL NOT NULL,
					value REAL,
					count REAL,
					sum REAL,
					min REAL,
					max REAL,
					bounds TEXT NOT NULL,
					buckets TEXT NOT NULL,
					UNIQUE (metric, time)
				) STRICT
			`
		yield* sql`CREATE INDEX metric_points_by_metric_time ON metric_points (metric, time)`
		yield* sql`CREATE INDEX metric_points_by_time ON metric_points (time)`
	}),
	// Pruning checks whether a trace still names each expired sender; spans, logs and metrics already index their resource.
	'0011_traces_by_resource': Effect.gen(function* () {
		yield* (yield* SqlClient.SqlClient)`CREATE INDEX traces_by_resource ON traces (resource)`
	}),
	// Pruning asks whether any span still names each expired statement; without this each batch scanned every span.
	'0012_spans_by_statement': Effect.gen(function* () {
		yield* (yield* SqlClient.SqlClient)`CREATE INDEX spans_by_statement ON spans (statement) WHERE statement IS NOT NULL`
	}),
	// No read showed a series' description or a point's start time.
	'0013_metric_fields': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`ALTER TABLE metrics DROP COLUMN description`
		yield* sql`ALTER TABLE metric_points DROP COLUMN start`
	}),
	// Count retained operations once. Only the last minute can still be waiting for a root.
	'0014_retained_operations': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		// UNIQUE (metric, time) already provides this index, including reverse seeks.
		yield* sql`DROP INDEX metric_points_by_metric_time`
		yield* sql`CREATE TABLE retained_operations (
			resource INTEGER PRIMARY KEY NOT NULL, runs INTEGER NOT NULL, failures INTEGER NOT NULL
		) STRICT`
		yield* sql`INSERT INTO retained_operations
			SELECT resource, count(*), sum(broken IS NOT NULL) FROM traces
			WHERE NOT waits AND name NOT LIKE '% (no route)' GROUP BY resource`
		const add = sql`
			INSERT INTO retained_operations
			SELECT new.resource, 1, new.broken IS NOT NULL
			WHERE NOT new.waits AND new.name NOT LIKE '% (no route)'
			ON CONFLICT (resource) DO UPDATE SET runs = runs + 1, failures = failures + excluded.failures;
		`
		const remove = sql`
			UPDATE retained_operations SET runs = runs - 1, failures = failures - (old.broken IS NOT NULL)
			WHERE resource = old.resource AND NOT old.waits AND old.name NOT LIKE '% (no route)';
			DELETE FROM retained_operations WHERE resource = old.resource AND runs = 0;
		`
		yield* sql`CREATE TRIGGER retained_insert AFTER INSERT ON traces BEGIN ${add} END`
		yield* sql`CREATE TRIGGER retained_delete AFTER DELETE ON traces BEGIN ${remove} END`
		yield* sql`CREATE TRIGGER retained_update AFTER UPDATE OF resource, name, waits, broken ON traces
			WHEN (old.resource, old.name, old.waits, old.broken) IS NOT (new.resource, new.name, new.waits, new.broken)
			BEGIN ${remove} ${add} END`
	}),
	// A series is also its kind and temporality, so a conflicting definition starts its own series instead of reinterpreting stored points. Series and points record whether Gateway identified their sender; stored rows stay identified, as 0007 kept spans and logs.
	'0015_metric_provenance': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`
			CREATE TABLE metrics_next (
				id INTEGER PRIMARY KEY NOT NULL,
				resource INTEGER NOT NULL,
				name TEXT NOT NULL,
				unit TEXT NOT NULL,
				kind INTEGER NOT NULL,
				monotonic INTEGER NOT NULL,
				temporality INTEGER NOT NULL,
				attributes TEXT NOT NULL,
				identified INTEGER NOT NULL,
				UNIQUE (resource, name, attributes, kind, temporality)
			) STRICT
		`
		yield* sql`
			CREATE TABLE metric_points_next (
				id INTEGER PRIMARY KEY NOT NULL,
				metric INTEGER NOT NULL REFERENCES metrics_next (id) ON DELETE CASCADE,
				time REAL NOT NULL,
				value REAL,
				count REAL,
				sum REAL,
				min REAL,
				max REAL,
				bounds TEXT NOT NULL,
				buckets TEXT NOT NULL,
				identified INTEGER NOT NULL,
				UNIQUE (metric, time)
			) STRICT
		`
		yield* sql`
			INSERT INTO metrics_next (id, resource, name, unit, kind, monotonic, temporality, attributes, identified)
			SELECT id, resource, name, unit, kind, monotonic, temporality, attributes, 1 FROM metrics
		`
		yield* sql`
			INSERT INTO metric_points_next (id, metric, time, value, count, sum, min, max, bounds, buckets, identified)
			SELECT id, metric, time, value, count, sum, min, max, bounds, buckets, 1 FROM metric_points
		`
		// Points first: with foreign keys on, dropping the series first would cascade into the old points it no longer needs.
		yield* sql`DROP TABLE metric_points`
		yield* sql`DROP TABLE metrics`
		// Renaming rewrites the new points' reference to the series table's final name.
		yield* sql`ALTER TABLE metrics_next RENAME TO metrics`
		yield* sql`ALTER TABLE metric_points_next RENAME TO metric_points`
		yield* sql`CREATE INDEX metric_points_by_time ON metric_points (time)`
	}),
	// Preserve metric ids and cumulative baselines when the next export uses sorted labels.
	'0016_metric_labels': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const rows = yield* SqlSchema.findAll({
			Request: Schema.Void,
			Result: Schema.Struct({attributes: MetricAttributes.json, id: Schema.Int}),
			execute: () => sql`SELECT id, attributes FROM metrics`
		})()
		const keys = yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)))(
			Record.fromIterableWith(rows, row => [`${row.id}`, MetricAttributes.seriesKey(row.attributes)])
		)
		// If old orders split a series, choose the first identified definition and point independently, as ingestion does.
		const collisions = yield* SqlSchema.findAll({
			Request: Schema.Void,
			Result: Schema.Struct({ids: Schema.fromJsonString(Schema.NonEmptyArray(Schema.Int))}),
			execute: () => sql`
				SELECT json_group_array(metrics.id ORDER BY identified DESC, metrics.id) AS ids
				FROM json_each(${keys}) AS labels JOIN metrics ON metrics.id = labels.key
				GROUP BY resource, name, labels.value, kind, temporality HAVING count(*) > 1
			`
		})()
		for (const collision of collisions) {
			yield* sql`
				DELETE FROM metric_points WHERE id IN (
					SELECT id FROM (
						SELECT id, row_number() OVER (PARTITION BY time ORDER BY identified DESC, id) AS position
						FROM metric_points WHERE metric IN ${sql.in(collision.ids)}
					) WHERE position > 1
				)
			`
			const merged = sql.in(Array.tailNonEmpty(collision.ids))
			yield* sql`UPDATE metric_points SET metric = ${collision.ids[0]} WHERE metric IN ${merged}`
			yield* sql`DELETE FROM metrics WHERE id IN ${merged}`
		}
		yield* sql`
			UPDATE metrics SET attributes = labels.value FROM json_each(${keys}) AS labels
			WHERE metrics.id = labels.key AND metrics.attributes <> labels.value
		`
	}),
	// Each trace is judged once, a day after it arrived: a routine success goes, the rest stay their thirty days. What is stored already is judged in the same small batches, a trace deleted before all its spans is named until they are gone, and a route that failed is counted until enough of its passes are kept.
	'0017_judged_traces': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`ALTER TABLE traces ADD COLUMN judged INTEGER NOT NULL DEFAULT 0`
		yield* sql`CREATE INDEX traces_unjudged ON traces (receivedAt, id) WHERE NOT judged`
		yield* sql`CREATE TABLE dropped_traces (trace INTEGER PRIMARY KEY NOT NULL) STRICT`
		yield* sql`CREATE TABLE recoveries (
			service TEXT NOT NULL, name TEXT NOT NULL, passes INTEGER NOT NULL, PRIMARY KEY (service, name)
		) STRICT, WITHOUT ROWID`
	}),
	// No read showed a trace's label, and nothing sends one.
	'0018_trace_label': Effect.gen(function* () {
		yield* (yield* SqlClient.SqlClient)`ALTER TABLE traces DROP COLUMN label`
	})
}
