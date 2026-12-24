import {Effect} from 'effect'

import {SqlClient} from 'effect/sql'

// The tables Telemetry owns, made at start in one transaction; one statement per `sql` call, since SQLite runs only the first statement of a string.
export const migrations = {
	'0018_baseline': Effect.gen(function* () {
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

		// Each trace is judged once, a day after it arrived: a routine success goes, the rest stay their thirty days.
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
		yield* sql`CREATE INDEX spans_by_name ON spans (name, start) WHERE kind = 0`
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
		// Logs are never updated: a stored digest ignores its retry.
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

		// Each sender's retained operations, counted once by the triggers on their traces.
		yield* sql`
			CREATE TABLE retained_operations (
				resource INTEGER PRIMARY KEY NOT NULL,
				runs INTEGER NOT NULL,
				failures INTEGER NOT NULL
			) STRICT
		`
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

		// A metric series is one sender's name, label set, kind and temporality: whether its points are delta (1) or cumulative (2). A conflicting definition starts its own series instead of reinterpreting stored points.
		yield* sql`
			CREATE TABLE metrics (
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
			CREATE TABLE metric_points (
				id INTEGER PRIMARY KEY NOT NULL,
				metric INTEGER NOT NULL REFERENCES metrics (id) ON DELETE CASCADE,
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
		yield* sql`CREATE INDEX metric_points_by_time ON metric_points (time)`
	}),
	// Counters go: traces hold the same facts. So do the senders nothing else names, and each sender's kept runs, which nothing reads. Subscriptions are found by time.
	'0019_drop_counters': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`DROP TABLE metric_points`
		yield* sql`DROP TABLE metrics`
		for (const change of ['insert', 'delete', 'update']) yield* sql`DROP TRIGGER ${sql(`retained_${change}`)}`
		yield* sql`DROP TABLE retained_operations`
		yield* sql`CREATE INDEX traces_by_stream ON traces (start) WHERE waits`
		yield* sql`DELETE FROM resources
			WHERE NOT EXISTS (SELECT 1 FROM traces WHERE resource = resources.id)
			AND NOT EXISTS (SELECT 1 FROM spans WHERE resource = resources.id)
			AND NOT EXISTS (SELECT 1 FROM logs WHERE resource = resources.id)`
	}),
	// A span's trace is read with its name, so a search for a common one never fetches each span.
	'0020_name_leads_to_trace': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`DROP INDEX spans_by_name`
		yield* sql`CREATE INDEX spans_by_name ON spans (name, start, trace) WHERE kind = 0`
	})
}
