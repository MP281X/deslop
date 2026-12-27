import {DateTime, Effect, Record, Schema, Struct, pipe} from 'effect'

import {Digest} from 'effect/crypto'
import {SqlClient, SqlSchema} from 'effect/sql'
import type {Statement} from 'effect/sql'

import {PageOrder, TagName} from './contract.ts'
import {searchable} from './shared.ts'

// The wide tags every note is filed under, in the order the wall's bar shows them.
const WIDE = [
	{
		definition:
			'Working with AI: prompts, agent rules and skills, checking and merging what agents write, models, prices, agent apps and MCP. Not software that only happens to be used by agents (software).',
		name: 'ai',
		symbol: 'sparkles'
	},
	{
		definition:
			'Building a screen: app layouts, components, forms, dashboards, pricing pages, wording, CSS, accessibility. Not whole websites or styles to admire (inspiration).',
		name: 'interface',
		symbol: 'macwindow'
	},
	{
		definition:
			'Looks to borrow: websites, portfolios, trends, visual styles, logos, icons, illustration, 3D and AI-made art, and galleries of them. Not palettes or fonts (colors-fonts), nor how a component works (interface).',
		name: 'inspiration',
		symbol: 'photo.on.rectangle.angled'
	},
	{
		definition: 'Palettes, colour pairs, gradients, contrast, typefaces and font pairings to pick from.',
		name: 'colors-fonts',
		symbol: 'paintpalette'
	},
	{
		definition:
			'Software and how it is built: languages, libraries, tests, databases, hosting, architecture, and apps worth using. Not AI tools or how to work with agents (ai).',
		name: 'software',
		symbol: 'chevron.left.forwardslash.chevron.right'
	},
	{
		definition:
			'Getting users, income and jobs: marketing, pricing psychology, sales, emails, CVs, interviews, habits.',
		name: 'growth',
		symbol: 'chart.line.uptrend.xyaxis'
	}
] as const

// The wide tag that takes the notes and the rules of each narrow one.
const TAKEN = [
	{old: 'agent-steering', wide: 'ai'},
	{old: 'agent-tools', wide: 'ai'},
	{old: 'ai-coding', wide: 'ai'},
	{old: 'ai-models', wide: 'ai'},
	{old: 'color', wide: 'colors-fonts'},
	{old: 'design-trends', wide: 'inspiration'},
	{old: 'design-workflow', wide: 'interface'},
	{old: 'engineering', wide: 'software'},
	{old: 'gaming', wide: 'software'},
	{old: 'generative-art', wide: 'inspiration'},
	{old: 'growth', wide: 'growth'},
	{old: 'interface', wide: 'interface'},
	{old: 'prompting', wide: 'ai'},
	{old: 'typography', wide: 'colors-fonts'},
	{old: 'ui-patterns', wide: 'interface'},
	{old: 'web-showcase', wide: 'inspiration'}
] as const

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
			Result: Schema.Struct({
				note: Schema.String,
				post: Schema.String,
				rowid: Schema.Int,
				rules: Schema.String,
				summary: Schema.String,
				tags: Schema.String,
				title: Schema.String
			}),
			execute: () => sql`
			SELECT rowid, title, summary, coalesce(note, '') AS note,
				(SELECT coalesce(group_concat(concat_ws(' ', value ->> 'heading', value ->> 'rule'), ' '), '') FROM json_each(iif(json_valid(lessons), lessons, '[]')) WHERE type = 'object') AS rules,
				(SELECT coalesce(group_concat(tag, ' '), '') FROM note_tags WHERE noteId = notes.id) AS tags,
				concat_ws(' ', author, text, url, document) AS post
			FROM notes WHERE ${condition}
		`
		})(),
		row =>
			Effect.andThen(
				sql`DELETE FROM note_search WHERE rowid = ${row.rowid}`,
				sql`INSERT INTO note_search ${sql.insert({...pipe(row, Struct.omit(['rowid']), Record.map(searchable)), rowid: row.rowid})}`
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

export function ruleKey(digest: Digest.Digest['Service'], rule: string) {
	return digest.digestHex(Digest.sha256, new TextEncoder().encode(rule))
}

function changeOf(sql: SqlClient.SqlClient, note: string) {
	return sql`
		INSERT INTO note_changes (id, version) VALUES (${sql.literal(note)}, (SELECT coalesce(max(version), 0) + 1 FROM note_changes))
			ON CONFLICT (id) DO UPDATE SET version = excluded.version;
	`
}

// The tables this service owns, made at start in one transaction; one statement per `sql` call, since SQLite runs only the first statement of a string.
const previous = {
	'0032_baseline': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		// SQLite reads a row from its start, so the long texts lists never ask for stand last. A column added later goes before them.
		yield* sql`
			CREATE TABLE notes (
				id TEXT PRIMARY KEY,
				createdAt INTEGER NOT NULL,
				source TEXT NOT NULL,
				status TEXT NOT NULL,
				title TEXT NOT NULL,
				summary TEXT NOT NULL,
				author TEXT,
				file TEXT,
				issue TEXT,
				url TEXT,
				openUrl TEXT,
				readAt INTEGER,
				retries INTEGER NOT NULL DEFAULT 0,
				retryAt INTEGER,
				identity TEXT,
				failure TEXT,
				site TEXT,
				text TEXT NOT NULL DEFAULT '',
				lessons TEXT,
				document TEXT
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
		// The last answer to each step a read paid for.
		yield* sql`
			CREATE TABLE note_answers (
				noteId TEXT NOT NULL REFERENCES notes (id) ON DELETE CASCADE,
				step TEXT NOT NULL,
				question TEXT NOT NULL,
				answer TEXT NOT NULL,
				PRIMARY KEY (noteId, step)
			) STRICT
		`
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
	// The list goes to its readers whole, so no change needs a number; a deleted note's search row still goes with it.
	'0033_list_whole': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		for (const trigger of [
			'notes_insert',
			'notes_update',
			'notes_delete',
			'note_tags_insert',
			'note_tags_update',
			'note_tags_delete'
		]) {
			yield* sql`DROP TRIGGER ${sql(trigger)}`
		}
		yield* sql`DROP TABLE note_changes`
		yield* sql`CREATE TRIGGER notes_delete AFTER DELETE ON notes BEGIN
			DELETE FROM note_search WHERE rowid = old.rowid;
		END`
		yield* sql`ALTER TABLE tags DROP COLUMN createdAt`
		yield* sql`ALTER TABLE tags DROP COLUMN symbol`
	}),
	// A picture's width over its height, so the wall knows a tile's shape before it draws.
	'0034_picture_shapes': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`ALTER TABLE note_pictures ADD COLUMN shape REAL`
	}),
	// Six wide tags take the notes and the pages of the narrow ones. A note keeps the first two its own lead to; a page keeps every rule, and the AI then puts them under headings.
	'0035_wide_tags': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`CREATE TEMP TABLE taken (old TEXT PRIMARY KEY, wide TEXT NOT NULL)`
		yield* sql`INSERT INTO taken ${sql.insert(TAKEN)}`
		yield* sql`
			CREATE TEMP TABLE filed AS
			SELECT noteId, wide, row_number() OVER (PARTITION BY noteId ORDER BY min(position)) - 1 AS position
			FROM note_tags JOIN taken ON old = tag GROUP BY noteId, wide
		`
		// The rules of the pages and those no page has taken yet, each once with every note that taught it.
		yield* sql`
			CREATE TEMP TABLE kept AS
			WITH said AS (
				SELECT wide, json_extract(rules.value, '$.rule') AS rule, notes.value AS note
				FROM pages JOIN taken ON old = tag, json_each(pages.rules) AS rules, json_each(rules.value, '$.notes') AS notes
				UNION
				SELECT wide, json_extract(lessons.value, '$.rule'), notes.id
				FROM taken JOIN tags ON tags.name = old JOIN note_tags ON note_tags.tag = old JOIN notes ON notes.id = noteId,
					json_each(notes.lessons) AS lessons
				WHERE notes.readAt > coalesce(tags.writtenAt, 0)
			)
			SELECT wide, json_group_array(json_object('heading', '', 'notes', json(notes), 'rule', rule)) AS rules
			FROM (SELECT wide, rule, json_group_array(note) AS notes FROM said GROUP BY wide, rule) GROUP BY wide
		`
		yield* sql`DELETE FROM note_tags`
		yield* sql`DELETE FROM pages WHERE tag IN (SELECT old FROM taken)`
		yield* sql`DROP TABLE tags`
		yield* sql`
			CREATE TABLE tags (
				name TEXT PRIMARY KEY,
				definition TEXT NOT NULL,
				symbol TEXT NOT NULL,
				writtenAt INTEGER
			) STRICT
		`
		yield* sql`INSERT INTO tags ${sql.insert(WIDE)}`
		yield* sql`UPDATE tags SET writtenAt = (SELECT max(readAt) FROM notes)`
		yield* sql`INSERT INTO pages (tag, rules) SELECT wide, rules FROM kept`
		yield* sql`INSERT INTO note_tags (noteId, position, tag) SELECT noteId, position, wide FROM filed WHERE position < 2`
		yield* sql`
			UPDATE note_search SET tags = coalesce((
				SELECT group_concat(tag, ' ') FROM note_tags JOIN notes ON notes.id = noteId WHERE notes.rowid = note_search.rowid
			), '')
		`
		yield* Effect.forEach(['taken', 'filed', 'kept'], table => sql`DROP TABLE ${sql(table)}`, {
			concurrency: 1,
			discard: true
		})
	}),
	// The note the AI writes of a post, before the long document it is read without. Those read earlier have none, and wait for theirs.
	'0036_written_notes': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`ALTER TABLE notes ADD COLUMN note TEXT`
		yield* sql`ALTER TABLE notes ADD COLUMN moved TEXT`
		yield* sql`UPDATE notes SET moved = document`
		yield* sql`ALTER TABLE notes DROP COLUMN document`
		yield* sql`ALTER TABLE notes RENAME COLUMN moved TO document`
		yield* sql`CREATE INDEX notes_by_unwritten ON notes (createdAt) WHERE status = 'ready' AND note IS NULL`
	}),
	// Each text in a column of its own, so a word counts by where it stands, and by its stem, so sidebars finds sidebar. The start fills the empty index.
	'0037_ranked_search': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`DROP TABLE note_search`
		yield* sql`CREATE VIRTUAL TABLE note_search USING fts5(title, summary, rules, note, tags, post, tokenize = 'porter unicode61')`
	})
}

export function migrations(digest: Digest.Digest['Service']) {
	return {
		...previous,
		'0038_live_lessons': Effect.gen(function* () {
			const sql = yield* SqlClient.SqlClient
			// A damaged document must not take every page (or this upgrade) down with it.
			yield* sql`CREATE VIEW teachings AS
				SELECT notes.id AS noteId, lesson.value AS lesson, lesson.value ->> 'rule' AS rule
				FROM notes, json_each(iif(json_valid(notes.lessons), notes.lessons, '[]')) lesson
				WHERE lesson.type = 'object' AND json_type(lesson.value, '$.rule') = 'text'`
			// By default each lesson goes to the note's current tags (null). An inherited citation can name another page without adding a tag to the wall.
			yield* sql`CREATE VIEW citations AS
				SELECT coalesce(scope.value, filed.tag) AS tag, teachings.noteId, rule
				FROM teachings, json_each(coalesce(lesson -> 'scope', '[null]')) scope
				LEFT JOIN note_tags filed ON filed.noteId = teachings.noteId AND scope.value IS NULL
				WHERE coalesce(scope.value, filed.tag) IS NOT NULL`
			// The two-tag limit could have left a citation on a page alone. Extend the existing lesson's scope or recover the missing words just once.
			yield* sql`CREATE TEMP TABLE extra AS
				SELECT noteId, rule, json_group_array(tag) AS tags FROM (
					SELECT pages.tag, cited.value AS noteId, item.value ->> 'rule' AS rule
					FROM pages, json_each(pages.rules) item, json_each(item.value, '$.notes') cited
					-- A completed re-read supersedes the older page, even if its last update was still queued.
					WHERE NOT EXISTS (
						SELECT 1 FROM notes JOIN tags ON tags.name = pages.tag
						WHERE notes.id = cited.value AND notes.readAt > tags.writtenAt
							AND iif(json_valid(notes.lessons), json_type(notes.lessons) = 'array', 0)
					)
					EXCEPT SELECT tag, noteId, rule FROM citations
				) GROUP BY noteId, rule`
			yield* sql`UPDATE notes SET lessons = (
				SELECT json_group_array(json(value)) FROM (
					SELECT iif(tags IS NULL, lesson, json_set(lesson, '$.scope', json_insert(tags, '$[#]', NULL))) AS value
					FROM teachings LEFT JOIN extra USING (noteId, rule) WHERE noteId = notes.id
					UNION ALL
					SELECT json_object('heading', '', 'rule', extra.rule, 'scope', json(tags))
					FROM extra LEFT JOIN teachings USING (noteId, rule) WHERE noteId = notes.id AND lesson IS NULL
				)
			) WHERE id IN (SELECT noteId FROM extra)`
			yield* indexNotes(sql, sql`id IN (SELECT noteId FROM extra)`)
			yield* sql`DROP TABLE extra`

			yield* sql`CREATE TABLE page_order (tag TEXT PRIMARY KEY REFERENCES tags(name), places TEXT NOT NULL) STRICT, WITHOUT ROWID`
			const pages = yield* SqlSchema.findAll({
				Request: Schema.Void,
				Result: Schema.Struct({
					rules: Schema.fromJsonString(Schema.Array(Schema.Struct({heading: Schema.String, rule: Schema.String}))),
					tag: TagName
				}),
				execute: () => sql`SELECT tag, rules FROM pages`
			})()
			for (const page of pages) {
				const places = yield* Effect.forEach(
					page.rules,
					rule => Effect.map(ruleKey(digest, rule.rule), key => ({heading: rule.heading, key})),
					{concurrency: 1}
				)
				const row = yield* Schema.encodeEffect(PageOrder.insert)({places, tag: page.tag})
				yield* sql`INSERT INTO page_order ${sql.insert(row)}`
			}
			yield* sql`DROP TABLE pages`
			yield* sql`DROP INDEX notes_by_unwritten`
			yield* sql`ALTER TABLE notes DROP COLUMN readAt`
			yield* sql`ALTER TABLE tags DROP COLUMN writtenAt`
		})
	}
}
