import {Effect} from 'effect'

import {SqlClient} from 'effect/sql'

export const migrations = {
	'0023_baseline': Effect.gen(function* () {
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
				judged INTEGER NOT NULL DEFAULT 0,
				early REAL
			) STRICT
		`
		yield* sql`CREATE INDEX traces_by_start ON traces (start) WHERE NOT waits`
		// Subscriptions are found by time.
		yield* sql`CREATE INDEX traces_by_stream ON traces (start) WHERE waits`
		yield* sql`CREATE INDEX traces_by_received ON traces (receivedAt)`
		// Pruning checks whether a trace still names each expired sender.
		yield* sql`CREATE INDEX traces_by_resource ON traces (resource)`
		yield* sql`CREATE INDEX traces_by_early ON traces (early, start) WHERE early IS NOT NULL`
		yield* sql`CREATE INDEX traces_by_operation_start ON traces (name, start DESC, id DESC) WHERE NOT waits`
		yield* sql`CREATE INDEX traces_by_operation_duration ON traces (name, duration DESC, start, id) WHERE NOT waits`
		yield* sql`CREATE INDEX traces_by_operation_failure ON traces (name, start DESC, duration DESC, id) WHERE NOT waits AND broken IS NOT NULL`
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
		// The quarters Scope was there to hear in, including quiet ones.
		yield* sql`CREATE TABLE heard (quarter INTEGER PRIMARY KEY NOT NULL) STRICT`
	}),
	'0024_failures_and_quarters': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		// What fails is kept beside the traces, small and in order, so no look at how the apps stand reads the traces themselves.
		yield* sql`
			CREATE TABLE steps (
				id INTEGER PRIMARY KEY NOT NULL,
				service TEXT NOT NULL,
				runtime TEXT NOT NULL,
				name TEXT NOT NULL,
				step TEXT NOT NULL,
				sender TEXT NOT NULL,
				side TEXT NOT NULL,
				UNIQUE (service, runtime, name, step, sender, side)
			) STRICT
		`
		yield* sql`
			CREATE TABLE failures (
				trace INTEGER PRIMARY KEY NOT NULL,
				step INTEGER NOT NULL,
				start REAL NOT NULL,
				build INTEGER NOT NULL,
				version TEXT,
				error TEXT
			) STRICT
		`
		yield* sql`CREATE INDEX failures_by_step ON failures (step, start)`
		yield* sql`CREATE INDEX failures_by_start ON failures (start, step)`
		yield* sql`
			CREATE TABLE passes (
				step INTEGER NOT NULL,
				trace INTEGER NOT NULL,
				start REAL NOT NULL,
				build INTEGER NOT NULL,
				PRIMARY KEY (step, trace)
			) STRICT, WITHOUT ROWID
		`
		yield* sql`CREATE INDEX passes_by_trace ON passes (trace)`
		// Each operation's runs by quarter of an hour, and the quarters to count again.
		yield* sql`
			CREATE TABLE quarters (
				quarter INTEGER NOT NULL,
				app TEXT NOT NULL,
				runtime TEXT NOT NULL,
				name TEXT NOT NULL,
				runs INTEGER NOT NULL,
				passes INTEGER NOT NULL,
				passed TEXT NOT NULL,
				failed TEXT NOT NULL,
				PRIMARY KEY (quarter, app, runtime, name)
			) STRICT, WITHOUT ROWID
		`
		// How often each ran, read a week at a time, without how long each run took.
		yield* sql`CREATE INDEX quarters_by_runs ON quarters (quarter, app, runs, passes)`
		yield* sql`CREATE TABLE stale_quarters (quarter INTEGER PRIMARY KEY NOT NULL) STRICT`
		yield* sql`CREATE TABLE usuals (quarter INTEGER PRIMARY KEY NOT NULL, usual TEXT NOT NULL) STRICT`
		// The traces only strangers wrote to, which go first when room runs out.
		yield* sql`CREATE TABLE strange_traces (trace INTEGER PRIMARY KEY NOT NULL) STRICT`

		// What was held open before its span said so: a listener at an app's tools, and the apps' line to Gateway.
		yield* sql`
			UPDATE traces SET waits = 1 WHERE NOT waits AND broken IS NULL AND (
				name = 'GET /api/identify/changes'
				OR id IN (SELECT trace FROM spans INDEXED BY spans_by_name WHERE name = 'subscriptions/listen')
			)
		`
		yield* sql`
			UPDATE spans SET kind = 1 WHERE kind = 0 AND (trace, span) IN (
				SELECT id, root FROM traces WHERE waits AND name IN ('GET /api/identify/changes', 'POST /mcp')
			)
		`

		// What the last week shows is carried over: its failures, and what passed since at the steps of a route that failed often enough to be told of.
		const build = sql`CAST(iif(actor.version LIKE '0.1.%', substr(actor.version, 5), ifnull(actor.version, 0)) AS INTEGER)`
		// Only what Gateway knows the sender of tells how a run went: named by its root, or by its first known step where that is a stranger's or never came.
		const root = sql`root.id = coalesce(
			(SELECT id FROM spans WHERE trace = t.id AND span = t.root AND parent IS NULL AND identified),
			(SELECT top.id FROM spans AS top WHERE top.trace = t.id AND top.identified AND NOT EXISTS (
				SELECT 1 FROM spans AS above WHERE above.trace = t.id AND above.span = top.parent AND above.identified
			) ORDER BY top.parent IS NOT NULL, top.start, top.id LIMIT 1)
		)`
		yield* sql`
			CREATE TEMP TABLE carried AS
			SELECT t.id AS trace, f.start + f.duration AS start, r.service, r.runtime, root.name, f.name AS step, actor.service AS sender,
				actor.runtime AS side, ${build} AS build, actor.version, coalesce(f.error, f.exception) AS error
			FROM traces t CROSS JOIN spans root ON ${root}
			CROSS JOIN resources r ON r.id = root.resource
			CROSS JOIN spans f ON f.id = (
				SELECT leaf.id FROM spans AS leaf WHERE leaf.trace = t.id AND leaf.status = 1 AND leaf.identified AND NOT EXISTS (
					SELECT 1 FROM spans AS child WHERE child.trace = t.id AND child.parent = leaf.span AND child.status = 1 AND child.identified
				) ORDER BY leaf.start, leaf.id LIMIT 1
			)
			CROSS JOIN resources actor ON actor.id = f.resource
			WHERE t.broken IS NOT NULL AND t.start >= (unixepoch() - 8 * 86400) * 1000
			AND root.duration IS NOT NULL AND root.name NOT LIKE '% (no route)'
		`
		yield* sql`
			INSERT INTO steps (service, runtime, name, step, sender, side)
			SELECT DISTINCT service, runtime, name, step, sender, side FROM carried
		`
		yield* sql`
			INSERT INTO failures (trace, step, start, build, version, error)
			SELECT trace, steps.id, start, build, version, error
			FROM carried JOIN steps USING (service, runtime, name, step, sender, side)
		`
		yield* sql`DROP TABLE carried`
		yield* sql`
			INSERT INTO passes (step, trace, start, build)
			SELECT failed.id, t.id, root.start, max(${build})
			FROM (
				SELECT * FROM (
					SELECT steps.*, min(failures.start) AS since,
						sum(count(*)) OVER (PARTITION BY service, runtime, name) AS times
					FROM steps JOIN failures ON failures.step = steps.id GROUP BY steps.id
				) WHERE times >= 3
			) AS failed
			CROSS JOIN spans p INDEXED BY spans_by_name ON p.name = failed.step AND p.start >= failed.since
			CROSS JOIN traces t ON t.id = p.trace
			CROSS JOIN spans root ON ${root} AND root.name = failed.name AND root.duration IS NOT NULL
			CROSS JOIN resources r ON r.id = root.resource AND r.service = failed.service AND r.runtime = failed.runtime
			CROSS JOIN resources actor ON actor.id = p.resource AND actor.service = failed.sender AND actor.runtime = failed.side
			WHERE p.identified AND p.duration IS NOT NULL
			GROUP BY failed.id, t.id HAVING max(p.status = 0) AND NOT max(p.status = 1)
		`
		yield* sql`
			INSERT INTO stale_quarters (quarter)
			SELECT DISTINCT CAST(start / 900000 AS INTEGER) FROM traces
			WHERE NOT waits AND start >= (unixepoch() - 9 * 86400) * 1000
		`
	})
}
