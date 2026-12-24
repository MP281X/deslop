import {DateTime, Effect, Record, Schema} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'
import type {Statement} from 'effect/sql'

import {searchable} from './shared.ts'

// The tags every note starts from, each with what belongs under it.
const SEEDED = {
	'ai-coding': 'Coding with AI assistants and agents: workflows, tools, MCP, reviews and automation around them.',
	'ai-models': 'AI models and the apps and APIs that serve them: releases, comparisons, costs and limits.',
	color: 'Colour palettes, contrast and how to pick and pair colours in interfaces.',
	'design-trends': 'Visual styles in fashion, such as liquid glass, bento grids and big type, and examples of them.',
	'design-workflow': 'How designers work: tools, handoff, mockups and process.',
	engineering:
		'Building software without AI at its centre: languages, testing, databases, performance, security and hosting.',
	'generative-art': 'Art made with code or AI image tools, and the styles and prompts behind it.',
	growth: 'Getting users and income: marketing, SEO, social media, e-commerce, careers and behaviour design.',
	interface: 'Interface and web design: layout, components, spacing, pricing pages, accessibility and patterns.',
	prompting: 'Writing prompts and instructions for AI models.',
	typography: 'Typefaces, pairing and setting type.'
} as const

// The search row of each note the condition selects, from its texts and tags as `searchable` spells them, so the index and a query fold text alike.
export const indexNotes = Effect.fn('Notes.indexNotes')(function* (
	sql: SqlClient.SqlClient,
	condition: Statement.Fragment
) {
	yield* Effect.forEach(
		yield* SqlSchema.findAll({
			Request: Schema.Void,
			Result: Schema.Struct({rowid: Schema.Int, tags: Schema.String, text: Schema.String}),
			execute: () => sql`
			SELECT rowid,
				concat_ws(' ', title, summary, author, text, url, document) AS text,
				coalesce((SELECT group_concat(tag, ' ') FROM note_tags WHERE noteId = notes.id), '') AS tags
			FROM notes WHERE ${condition}
		`
		})(),
		row =>
			Effect.andThen(
				sql`DELETE FROM note_search WHERE rowid = ${row.rowid}`,
				sql`INSERT INTO note_search(rowid, text, tags) VALUES (${row.rowid}, ${searchable(row.text)}, ${searchable(row.tags)})`
			),
		{concurrency: 1, discard: true}
	)
})

// Only membership changed. Keep the document out of memory and update the folded tags in place.
export const indexTags = Effect.fn('Notes.indexTags')(function* (
	sql: SqlClient.SqlClient,
	condition: Statement.Fragment
) {
	yield* Effect.forEach(
		yield* SqlSchema.findAll({
			Request: Schema.Void,
			Result: Schema.Struct({rowid: Schema.Int, tags: Schema.String}),
			execute:
				() => sql`SELECT rowid, coalesce((SELECT group_concat(tag, ' ') FROM note_tags WHERE noteId = notes.id), '') AS tags
			FROM notes WHERE ${condition}`
		})(),
		row => sql`UPDATE note_search SET tags = ${searchable(row.tags)} WHERE rowid = ${row.rowid}`,
		{concurrency: 1, discard: true}
	)
})

function changeOf(sql: SqlClient.SqlClient, note: string) {
	return sql`
		INSERT INTO note_changes (id, version) VALUES (${sql.literal(note)}, (SELECT coalesce(max(version), 0) + 1 FROM note_changes))
			ON CONFLICT (id) DO UPDATE SET version = excluded.version;
	`
}

// The tables this service owns, made at start in one transaction; one statement per `sql` call, since SQLite runs only the first statement of a string.
export const migrations = {
	'0028_baseline': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`
			CREATE TABLE notes (
				id TEXT PRIMARY KEY,
				createdAt INTEGER NOT NULL,
				requester TEXT NOT NULL,
				source TEXT NOT NULL,
				status TEXT NOT NULL,
				title TEXT NOT NULL,
				summary TEXT NOT NULL,
				text TEXT NOT NULL,
				author TEXT,
				file TEXT,
				issue TEXT,
				url TEXT,
				openUrl TEXT,
				openUrlOrder TEXT,
				document TEXT,
				lessons TEXT,
				readAt INTEGER,
				retries INTEGER NOT NULL DEFAULT 0,
				retryAt INTEGER,
				identity TEXT,
				failure TEXT,
				deleteAt INTEGER,
				site TEXT
			) STRICT
		`
		yield* sql`CREATE INDEX notes_by_created ON notes (createdAt, id)`
		yield* sql`CREATE INDEX notes_by_url ON notes (url)`
		yield* sql`CREATE INDEX notes_by_site ON notes (site)`
		// A unique key keeps concurrent captures to one note.
		yield* sql`CREATE UNIQUE INDEX notes_by_identity ON notes (identity)`
		// The scheduler reads only small pending sets: organizing notes and failed retries.
		yield* sql`CREATE INDEX notes_by_organizing ON notes (id) WHERE status = 'organizing'`
		yield* sql`CREATE INDEX notes_by_retry ON notes (retryAt, id) WHERE status = 'failed'`
		// A deleted note stays until its due time so Undo can bring it back. Readers use the view, which leaves those out; a new capture also looks among them.
		yield* sql`CREATE INDEX notes_by_deletion ON notes (deleteAt) WHERE deleteAt IS NOT NULL`
		yield* sql`CREATE VIEW saved_notes AS SELECT rowid, * FROM notes WHERE deleteAt IS NULL`
		yield* sql`CREATE TABLE retired_notes (id TEXT PRIMARY KEY, mergedInto TEXT) STRICT`
		yield* sql`
			CREATE TABLE note_pictures (
				noteId TEXT NOT NULL REFERENCES notes (id) ON DELETE CASCADE,
				position INTEGER NOT NULL,
				type TEXT NOT NULL,
				folder TEXT,
				fingerprint TEXT,
				PRIMARY KEY (noteId, position)
			) STRICT, WITHOUT ROWID
		`
		yield* sql`CREATE INDEX picture_fingerprints ON note_pictures (fingerprint) WHERE fingerprint IS NOT NULL`
		// Each site's own icon, kept once for all its notes.
		yield* sql`CREATE TABLE site_icons (site TEXT PRIMARY KEY, icon BLOB, hash TEXT, checkedAt INTEGER NOT NULL) STRICT`

		yield* sql`
			CREATE TABLE tags (
				name TEXT PRIMARY KEY,
				definition TEXT,
				createdAt INTEGER NOT NULL DEFAULT 0,
				writtenAt INTEGER,
				symbol TEXT
			) STRICT
		`
		const now = DateTime.toEpochMillis(yield* DateTime.now)
		yield* Effect.forEach(
			Record.toEntries(SEEDED),
			entry => sql`INSERT INTO tags (name, definition, createdAt) VALUES (${entry[0]}, ${entry[1]}, ${now})`,
			{concurrency: 1, discard: true}
		)
		yield* sql`
			CREATE TABLE note_tags (
				noteId TEXT NOT NULL REFERENCES notes (id) ON DELETE CASCADE,
				tag TEXT NOT NULL REFERENCES tags (name),
				position INTEGER NOT NULL,
				PRIMARY KEY (noteId, tag)
			) STRICT, WITHOUT ROWID
		`
		yield* sql`CREATE INDEX note_tags_by_tag ON note_tags (tag)`
		yield* sql`CREATE TABLE pages (tag TEXT PRIMARY KEY, rules TEXT NOT NULL) STRICT, WITHOUT ROWID`

		// The service writes each search row from text `searchable` folds; a trigger removes a deleted note's.
		yield* sql`CREATE VIRTUAL TABLE note_search USING fts5(text, tags, tokenize = 'unicode61')`
		// Every write to a note or its tags gives the note the next change version.
		yield* sql`CREATE TABLE note_changes (id TEXT PRIMARY KEY, version INTEGER NOT NULL) STRICT`
		yield* sql`CREATE INDEX note_changes_by_version ON note_changes (version)`
		yield* sql`CREATE TRIGGER notes_insert AFTER INSERT ON notes BEGIN ${changeOf(sql, 'new.id')} END`
		yield* sql`CREATE TRIGGER notes_update AFTER UPDATE ON notes BEGIN ${changeOf(sql, 'new.id')} END`
		yield* sql`CREATE TRIGGER notes_delete AFTER DELETE ON notes BEGIN
			DELETE FROM note_search WHERE rowid = old.rowid;
			${changeOf(sql, 'old.id')}
		END`
		yield* sql`CREATE TRIGGER note_tags_insert AFTER INSERT ON note_tags BEGIN ${changeOf(sql, 'new.noteId')} END`
		yield* sql`CREATE TRIGGER note_tags_update AFTER UPDATE ON note_tags BEGIN ${changeOf(sql, 'new.noteId')} END`
		yield* sql`CREATE TRIGGER note_tags_delete AFTER DELETE ON note_tags BEGIN ${changeOf(sql, 'old.noteId')} END`
	}),
	// A deleted note is gone at once: nothing waits for an Undo, and readers need no view that leaves it out.
	'0029_no_waiting_deletions': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`INSERT OR REPLACE INTO retired_notes (id, mergedInto) SELECT id, NULL FROM notes WHERE deleteAt IS NOT NULL`
		yield* sql`DELETE FROM notes WHERE deleteAt IS NOT NULL`
		yield* sql`DROP VIEW saved_notes`
		yield* sql`DROP INDEX notes_by_deletion`
		yield* sql`ALTER TABLE notes DROP COLUMN deleteAt`
	}),
	// SQLite reads a row from its start, so what lists never ask for stands last. A column added later goes before these the same way.
	'0030_long_texts_last': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`DROP TRIGGER notes_update`
		yield* sql`ALTER TABLE notes ADD COLUMN lastText TEXT NOT NULL DEFAULT ''`
		yield* sql`ALTER TABLE notes ADD COLUMN lastLessons TEXT`
		yield* sql`ALTER TABLE notes ADD COLUMN lastDocument TEXT`
		yield* sql`UPDATE notes SET lastText = text, lastLessons = lessons, lastDocument = document`
		yield* sql`ALTER TABLE notes DROP COLUMN text`
		yield* sql`ALTER TABLE notes DROP COLUMN lessons`
		yield* sql`ALTER TABLE notes DROP COLUMN document`
		yield* sql`ALTER TABLE notes RENAME COLUMN lastText TO text`
		yield* sql`ALTER TABLE notes RENAME COLUMN lastLessons TO lessons`
		yield* sql`ALTER TABLE notes RENAME COLUMN lastDocument TO document`
		yield* sql`CREATE TRIGGER notes_update AFTER UPDATE ON notes BEGIN ${changeOf(sql, 'new.id')} END`
	}),
	// A read keeps the last answer to each step it paid for beside its note instead of in a workflow engine's tables, and nothing names who asked or orders shares any more.
	'0031_answers': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`
			CREATE TABLE note_answers (
				noteId TEXT NOT NULL REFERENCES notes (id) ON DELETE CASCADE,
				step TEXT NOT NULL,
				question TEXT NOT NULL,
				answer TEXT NOT NULL,
				PRIMARY KEY (noteId, step)
			) STRICT
		`
		yield* sql`ALTER TABLE notes DROP COLUMN openUrlOrder`
		yield* sql`ALTER TABLE notes DROP COLUMN requester`
		for (const table of ['cluster_messages', 'cluster_replies', 'cluster_migrations']) {
			yield* sql`DROP TABLE IF EXISTS ${sql(table)}`
		}
	}),
	// A video from YouTube is from YouTube, no website.
	'0032_youtube': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`UPDATE notes SET source = 'YouTube' WHERE site = 'youtube.com'`
	})
}
