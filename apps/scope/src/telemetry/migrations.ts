import {Effect} from 'effect'

import {SqlClient} from 'effect/sql'

import {QUARTER_MS} from '@deslop/components/squares'

// The tables Telemetry owns, made at start in one transaction; one statement per `sql` call, since SQLite runs only the first statement of a string.
export const migrations = {
	'0020_baseline': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		// Senders and statements are stored once, and rows name them by integer.
		yield* sql`
			CREATE TABLE resources (
				id INTEGER PRIMARY KEY NOT NULL,
				service TEXT NOT NULL,
				runtime TEXT NOT NULL,
				run INTEGER,
				version TEXT
			) STRICT
		`
		// UNIQUE keeps NULLs apart, so an absent run or release compares as a marker no real one takes.
		yield* sql`CREATE UNIQUE INDEX resources_by_sender ON resources (service, runtime, ifnull(run, 0), ifnull(version, ''))`
		yield* sql`CREATE TABLE statements (id INTEGER PRIMARY KEY NOT NULL, text TEXT NOT NULL UNIQUE) STRICT`

		yield* sql`
			CREATE TABLE traces (
				id INTEGER PRIMARY KEY NOT NULL,
				traceId BLOB UNIQUE,
				resource INTEGER NOT NULL,
				name TEXT NOT NULL,
				start REAL NOT NULL,
				duration REAL NOT NULL,
				spans INTEGER NOT NULL,
				broken BLOB,
				rooted INTEGER NOT NULL,
				waits INTEGER NOT NULL,
				receivedAt INTEGER NOT NULL,
				end REAL NOT NULL DEFAULT 0,
				root BLOB,
				judged INTEGER NOT NULL DEFAULT 0
			) STRICT
		`
		yield* sql`CREATE INDEX traces_by_start ON traces (start) WHERE NOT waits`
		// Subscriptions are found by time.
		yield* sql`CREATE INDEX traces_by_stream ON traces (start) WHERE waits`
		yield* sql`CREATE INDEX traces_by_received ON traces (receivedAt)`
		// Pruning checks whether a trace still names each expired sender.
		yield* sql`CREATE INDEX traces_by_resource ON traces (resource)`
		yield* sql`CREATE INDEX traces_unjudged ON traces (receivedAt, id) WHERE NOT judged`
		yield* sql`CREATE INDEX traces_by_operation_start ON traces (name, start DESC, id DESC) WHERE NOT waits`
		yield* sql`CREATE INDEX traces_by_operation_duration ON traces (name, duration DESC, start, id) WHERE NOT waits`
		yield* sql`CREATE INDEX traces_by_operation_failure ON traces (name, start DESC, duration DESC, id) WHERE NOT waits AND broken IS NOT NULL`
		yield* sql`CREATE INDEX traces_by_sender_failure ON traces (resource, name, start DESC, id DESC) WHERE NOT waits AND broken IS NOT NULL`
		// A trace deleted before all its spans is named here until they are gone.
		yield* sql`CREATE TABLE dropped_traces (trace INTEGER PRIMARY KEY NOT NULL) STRICT`

		// `identified` records whether Gateway identified the row's sender, here and in every table below.
		yield* sql`
			CREATE TABLE spans (
				id INTEGER PRIMARY KEY NOT NULL,
				trace INTEGER NOT NULL,
				span BLOB NOT NULL,
				parent BLOB,
				resource INTEGER NOT NULL,
				name TEXT NOT NULL,
				kind INTEGER NOT NULL,
				start REAL NOT NULL,
				duration REAL,
				status INTEGER NOT NULL,
				error TEXT,
				exception TEXT,
				statement INTEGER,
				attributes TEXT NOT NULL,
				identified INTEGER NOT NULL DEFAULT 1,
				UNIQUE (trace, span)
			) STRICT
		`
		// With its trace, so a search by name never fetches the spans themselves.
		yield* sql`CREATE INDEX spans_by_name ON spans (name, start, kind, trace)`
		yield* sql`CREATE INDEX spans_by_resource ON spans (resource, start)`
		// Pruning asks whether any span still names each expired statement.
		yield* sql`CREATE INDEX spans_by_statement ON spans (statement) WHERE statement IS NOT NULL`
		yield* sql`CREATE INDEX spans_by_trace_start ON spans (trace, start, id)`
		yield* sql`CREATE INDEX spans_by_trace_end ON spans (trace, (start + coalesce(duration, 0)) DESC)`
		yield* sql`CREATE INDEX spans_by_trace_failure ON spans (trace, start, id) WHERE status = 1`
		yield* sql`CREATE INDEX spans_by_trace_parent_status ON spans (trace, parent, status)`
		yield* sql`
			CREATE TRIGGER spans_counted AFTER INSERT ON spans BEGIN
				UPDATE traces SET spans = spans + 1 WHERE id = new.trace;
			END
		`
		yield* sql`
			CREATE TABLE span_links (
				trace INTEGER NOT NULL,
				span BLOB NOT NULL,
				linkedTrace BLOB NOT NULL,
				linkedSpan BLOB NOT NULL,
				PRIMARY KEY (trace, span, linkedTrace, linkedSpan)
			) STRICT, WITHOUT ROWID
		`
		yield* sql`CREATE INDEX span_links_by_linked ON span_links (linkedTrace)`

		yield* sql`
			CREATE TABLE logs (
				id INTEGER PRIMARY KEY NOT NULL,
				trace INTEGER NOT NULL,
				span BLOB,
				resource INTEGER NOT NULL,
				time REAL NOT NULL,
				severity INTEGER NOT NULL,
				message TEXT NOT NULL,
				attributes TEXT NOT NULL,
				identified INTEGER NOT NULL DEFAULT 1
			) STRICT
		`
		yield* sql`CREATE INDEX logs_by_time ON logs (time)`
		yield* sql`CREATE INDEX logs_by_trace ON logs (trace)`
		yield* sql`CREATE INDEX logs_by_trace_span_time ON logs (trace, span, time, id)`
		yield* sql`CREATE INDEX logs_by_resource ON logs (resource, time)`

		// The search indexes read their text from the rows themselves; triggers keep them in step with every write.
		yield* sql`
			CREATE VIRTUAL TABLE span_search USING fts5 (
				name, attributes, error, exception, content = 'spans', content_rowid = 'id', columnsize = 0
			)
		`
		yield* sql`
			CREATE TRIGGER spans_indexed AFTER INSERT ON spans BEGIN
				INSERT INTO span_search (rowid, name, attributes, error, exception)
				VALUES (new.id, new.name, new.attributes, new.error, new.exception);
			END
		`
		yield* sql`
			CREATE TRIGGER spans_reindexed AFTER UPDATE OF name, attributes, error, exception ON spans BEGIN
				INSERT INTO span_search (span_search, rowid, name, attributes, error, exception)
				VALUES ('delete', old.id, old.name, old.attributes, old.error, old.exception);
				INSERT INTO span_search (rowid, name, attributes, error, exception)
				VALUES (new.id, new.name, new.attributes, new.error, new.exception);
			END
		`
		yield* sql`
			CREATE TRIGGER spans_unindexed AFTER DELETE ON spans BEGIN
				INSERT INTO span_search (span_search, rowid, name, attributes, error, exception)
				VALUES ('delete', old.id, old.name, old.attributes, old.error, old.exception);
			END
		`
		yield* sql`
			CREATE VIRTUAL TABLE log_search USING fts5 (
				message, attributes, content = 'logs', content_rowid = 'id', columnsize = 0
			)
		`
		// Logs are never updated.
		yield* sql`
			CREATE TRIGGER logs_indexed AFTER INSERT ON logs BEGIN
				INSERT INTO log_search (rowid, message, attributes) VALUES (new.id, new.message, new.attributes);
			END
		`
		yield* sql`
			CREATE TRIGGER logs_unindexed AFTER DELETE ON logs BEGIN
				INSERT INTO log_search (log_search, rowid, message, attributes)
				VALUES ('delete', old.id, old.message, old.attributes);
			END
		`
	}),
	// No trace is judged a day after it arrived any more. `traces.judged` stays: dropping it rewrites every trace, which outlasts the time an update has to answer.
	'0021_no_judging': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`DROP INDEX traces_unjudged`
		yield* sql`DROP INDEX traces_by_sender_failure`
	}),
	// The quarters of an hour Scope was there to hear in, as one without a run may only be a quiet one. Those from before it was written down count when anything was heard within an hour of them.
	'0022_heard': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`CREATE TABLE heard (quarter INTEGER PRIMARY KEY NOT NULL) STRICT`
		yield* sql`
			INSERT INTO heard (quarter)
			WITH started AS (SELECT DISTINCT CAST(start / ${QUARTER_MS} AS INTEGER) AS quarter FROM traces)
			SELECT DISTINCT started.quarter + near.value FROM started CROSS JOIN json_each('[-4,-3,-2,-1,0,1,2,3,4]') AS near
			WHERE started.quarter + near.value BETWEEN (SELECT min(quarter) FROM started) AND (SELECT max(quarter) FROM started)
		`
	}),
	// Only the rare trace with an early child needs to widen a step search beyond its cutoff.
	'0023_early_children': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`ALTER TABLE traces ADD COLUMN early REAL`
		yield* sql`UPDATE traces SET early = (SELECT min(start) FROM spans WHERE trace = traces.id)
			WHERE EXISTS (SELECT 1 FROM spans WHERE trace = traces.id AND start < traces.start)`
		yield* sql`CREATE INDEX traces_by_early ON traces (start, early) WHERE early IS NOT NULL`
	})
}
