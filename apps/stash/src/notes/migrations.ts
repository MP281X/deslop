import type {Context, FileSystem, Path} from 'effect'
import {Array, DateTime, Effect, Function, Option, Record, Result, Schema, String, Struct, pipe} from 'effect'

import type {Digest} from 'effect/crypto'
import {Migrator, SqlClient, SqlSchema} from 'effect/sql'
import type {Statement} from 'effect/sql'

import {withoutLinkedPageChrome} from './chrome.ts'
import {NoteId, tagSymbolOf} from './contract.ts'
import {withoutLinkQuote, withoutMediaLinks, withoutRepeatedLinks} from './document.ts'
import {keptIdentities} from './identity.ts'
import {searchable, siteOf} from './shared.ts'

const NOTE_UPDATE = {event: 'UPDATE', note: 'new.id', table: 'notes', trigger: 'notes_update'}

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

// Where each tag of the first organizer goes among the seeded tags.
const FOLDED = {
	'access-control': 'engineering',
	accessibility: 'interface',
	'ai-agents': 'ai-coding',
	'ai-assistant-apps': 'ai-models',
	'ai-coding': 'ai-coding',
	'ai-models': 'ai-models',
	'ai-observability': 'ai-coding',
	'anime-manga': 'generative-art',
	'behavioral-design': 'growth',
	'cloud-hosting': 'engineering',
	'code-review': 'ai-coding',
	'color-palettes': 'color',
	databases: 'engineering',
	'design-trends': 'design-trends',
	'design-workflow': 'design-workflow',
	'distributed-systems': 'engineering',
	ecommerce: 'growth',
	'email-marketing': 'growth',
	'formal-verification': 'engineering',
	'game-development': 'engineering',
	'generative-art': 'generative-art',
	'job-search': 'growth',
	'llm-apis': 'ai-models',
	'macos-apps': 'interface',
	mcp: 'ai-coding',
	performance: 'engineering',
	'programming-techniques': 'engineering',
	'prompt-writing': 'prompting',
	security: 'engineering',
	seo: 'growth',
	'social-media': 'growth',
	'startup-growth': 'growth',
	testing: 'engineering',
	travel: 'growth',
	typescript: 'engineering',
	typography: 'typography',
	'ui-design': 'interface',
	'voice-input': 'ai-models',
	'web-design': 'interface',
	'workflow-automation': 'ai-coding'
}

const PERMANENT_ISSUES = [
	'The link is not a web address.',
	'The link points to a private network.',
	'Only public web links can be read.',
	'The source is too large to read.'
]
const UNAVAILABLE_ISSUES = ['Start the app with --domain', 'AI processing is unavailable.']

// The marks 0009 chose from, as they were then.
const HASHED_SYMBOLS = [
	'book.closed',
	'brain.head.profile',
	'bubble.left.and.bubble.right',
	'chart.line.uptrend.xyaxis',
	'cube',
	'globe',
	'graduationcap',
	'hammer',
	'lightbulb',
	'link',
	'paintpalette',
	'paintbrush.pointed',
	'photo',
	'puzzlepiece.extension',
	'shippingbox',
	'sparkles',
	'swift',
	'terminal',
	'textformat',
	'theatermasks',
	'wrench.and.screwdriver'
] as const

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

// 0009's stable mark for a tag's name; a tag still wearing it wears no choice of the organizer's.
function hashedSymbol(name: string) {
	return (
		HASHED_SYMBOLS[
			Array.reduce(
				Array.fromIterable(name),
				0,
				(sum, character) =>
					(sum * 31 + pipe(character, String.codePointAt(0), Option.getOrElse(Function.constant(0)))) % 997
			) % HASHED_SYMBOLS.length
		] ?? 'book.closed'
	)
}

function recordChange(
	sql: SqlClient.SqlClient,
	change: {readonly event: string; readonly note: string; readonly table: string; readonly trigger: string}
) {
	return sql`CREATE TRIGGER ${sql(change.trigger)} AFTER ${sql.literal(change.event)} ON ${sql(change.table)} BEGIN
		INSERT INTO note_changes(id, version) VALUES(${sql.literal(change.note)}, (SELECT coalesce(max(version), 0) + 1 FROM note_changes))
			ON CONFLICT(id) DO UPDATE SET version = excluded.version;
	END`
}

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

export type NoteFiles = Digest.Digest | FileSystem.FileSystem | Path.Path

// The tables this service owns, made and changed at start in one transaction; one statement per `sql` call, since SQLite runs only the first statement of a string. The notes' files are read where a migration compares saved bytes.
export function migrations(files: Context.Context<NoteFiles>) {
	return Migrator.make({})({
		loader: Migrator.fromRecord({
			'0001_notes': Effect.gen(function* () {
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
						content TEXT NOT NULL,
						author TEXT,
						body TEXT,
						file TEXT,
						image TEXT,
						issue TEXT,
						screenText TEXT,
						topics TEXT,
						transcript TEXT,
						url TEXT
					) STRICT
				`
				yield* sql`CREATE INDEX notes_by_created ON notes (createdAt, id)`
				yield* sql`CREATE INDEX notes_by_url ON notes (url)`
				yield* sql`CREATE TABLE tags (name TEXT PRIMARY KEY, definition TEXT) STRICT`
				yield* sql`
					CREATE TABLE note_tags (
						noteId TEXT NOT NULL REFERENCES notes (id) ON DELETE CASCADE,
						tag TEXT NOT NULL REFERENCES tags (name),
						position INTEGER NOT NULL,
						PRIMARY KEY (noteId, tag)
					) STRICT, WITHOUT ROWID
				`
				yield* sql`CREATE INDEX note_tags_by_tag ON note_tags (tag)`
			}),
			'0002_search_changes': Effect.gen(function* () {
				const sql = yield* SqlClient.SqlClient
				yield* sql`CREATE VIRTUAL TABLE note_search USING fts5(text, tags, tokenize = 'unicode61')`
				yield* sql`INSERT INTO note_search(rowid, text, tags)
					SELECT rowid, concat_ws(' ', title, summary, author, text, content, topics, body, screenText, transcript, url),
						(SELECT group_concat(tag, ' ') FROM note_tags WHERE noteId = notes.id) FROM notes`
				yield* sql`CREATE TABLE note_changes (id TEXT PRIMARY KEY, version INTEGER NOT NULL) STRICT`
				yield* sql`CREATE INDEX note_changes_by_version ON note_changes(version)`
				yield* sql`CREATE TRIGGER notes_insert AFTER INSERT ON notes BEGIN
					INSERT INTO note_search(rowid, text, tags) VALUES(new.rowid,
						concat_ws(' ', new.title, new.summary, new.author, new.text, new.content, new.topics, new.body, new.screenText, new.transcript, new.url), '');
					INSERT INTO note_changes(id, version) VALUES(new.id, (SELECT coalesce(max(version), 0) + 1 FROM note_changes))
						ON CONFLICT(id) DO UPDATE SET version = excluded.version;
				END`
				yield* sql`CREATE TRIGGER notes_update AFTER UPDATE ON notes BEGIN
					UPDATE note_search SET text = concat_ws(' ', new.title, new.summary, new.author, new.text, new.content, new.topics, new.body, new.screenText, new.transcript, new.url) WHERE rowid = new.rowid;
					INSERT INTO note_changes(id, version) VALUES(new.id, (SELECT coalesce(max(version), 0) + 1 FROM note_changes))
						ON CONFLICT(id) DO UPDATE SET version = excluded.version;
				END`
				yield* sql`CREATE TRIGGER notes_delete AFTER DELETE ON notes BEGIN
					DELETE FROM note_search WHERE rowid = old.rowid;
					INSERT INTO note_changes(id, version) VALUES(old.id, (SELECT coalesce(max(version), 0) + 1 FROM note_changes))
						ON CONFLICT(id) DO UPDATE SET version = excluded.version;
				END`
				yield* sql`CREATE TRIGGER note_tags_insert AFTER INSERT ON note_tags BEGIN
					UPDATE note_search SET tags = (SELECT group_concat(tag, ' ') FROM note_tags WHERE noteId = new.noteId)
						WHERE rowid = (SELECT rowid FROM notes WHERE id = new.noteId);
					INSERT INTO note_changes(id, version) VALUES(new.noteId, (SELECT coalesce(max(version), 0) + 1 FROM note_changes))
						ON CONFLICT(id) DO UPDATE SET version = excluded.version;
				END`
				yield* sql`CREATE TRIGGER note_tags_delete AFTER DELETE ON note_tags BEGIN
					UPDATE note_search SET tags = (SELECT group_concat(tag, ' ') FROM note_tags WHERE noteId = old.noteId)
						WHERE rowid = (SELECT rowid FROM notes WHERE id = old.noteId);
					INSERT INTO note_changes(id, version) VALUES(old.noteId, (SELECT coalesce(max(version), 0) + 1 FROM note_changes))
						ON CONFLICT(id) DO UPDATE SET version = excluded.version;
				END`
			}),
			'0003_retired_notes': Effect.flatMap(
				SqlClient.SqlClient,
				sql => sql`CREATE TABLE retired_notes (id TEXT PRIMARY KEY, mergedInto TEXT) STRICT`
			),
			// The service writes each search row from text `searchable` folds, so the triggers keep only the change versions.
			'0004_searchable_text': Effect.gen(function* () {
				const sql = yield* SqlClient.SqlClient
				yield* Effect.forEach(
					[
						{event: 'INSERT', note: 'new.id', table: 'notes', trigger: 'notes_insert'},
						NOTE_UPDATE,
						{event: 'INSERT', note: 'new.noteId', table: 'note_tags', trigger: 'note_tags_insert'},
						{event: 'DELETE', note: 'old.noteId', table: 'note_tags', trigger: 'note_tags_delete'}
					],
					change => Effect.andThen(sql`DROP TRIGGER ${sql(change.trigger)}`, recordChange(sql, change)),
					{concurrency: 1, discard: true}
				)
				// 0008 writes every search row again once the later columns exist.
				yield* sql`DELETE FROM note_search`
			}),
			'0005_cover_revision': Effect.gen(function* () {
				const sql = yield* SqlClient.SqlClient
				yield* sql`ALTER TABLE notes ADD COLUMN coverRevision TEXT`
				// Backfilling cover metadata is not a change to any saved note.
				yield* sql`DROP TRIGGER notes_update`
				yield* sql`UPDATE notes SET coverRevision = 'original' WHERE image IS NOT NULL`
				yield* recordChange(sql, NOTE_UPDATE)
			}),
			'0006_capture_target': Effect.gen(function* () {
				const sql = yield* SqlClient.SqlClient
				yield* sql`ALTER TABLE notes ADD COLUMN openUrl TEXT`
				yield* sql`ALTER TABLE notes ADD COLUMN openUrlOrder TEXT`
			}),
			// Each note becomes one document with its pictures, and each tag a page of rules whose revisions stay.
			'0007_documents_pages': Effect.gen(function* () {
				const sql = yield* SqlClient.SqlClient
				yield* sql`ALTER TABLE notes ADD COLUMN document TEXT`
				yield* sql`ALTER TABLE notes ADD COLUMN lessons TEXT`
				yield* sql`ALTER TABLE notes ADD COLUMN readAt INTEGER`
				yield* sql`ALTER TABLE notes ADD COLUMN rereadIssue TEXT`
				yield* sql`
					CREATE TABLE note_pictures (
						noteId TEXT NOT NULL REFERENCES notes (id) ON DELETE CASCADE,
						position INTEGER NOT NULL,
						type TEXT NOT NULL,
						PRIMARY KEY (noteId, position)
					) STRICT, WITHOUT ROWID
				`
				yield* sql`ALTER TABLE tags ADD COLUMN createdAt INTEGER NOT NULL DEFAULT 0`
				yield* sql`ALTER TABLE tags ADD COLUMN writtenAt INTEGER`
				yield* sql`
					CREATE TABLE page_revisions (
						tag TEXT NOT NULL,
						revision INTEGER NOT NULL,
						createdAt INTEGER NOT NULL,
						rules TEXT NOT NULL,
						PRIMARY KEY (tag, revision)
					) STRICT, WITHOUT ROWID
				`
				yield* sql`
					CREATE TABLE rule_changes (
						tag TEXT NOT NULL,
						revision INTEGER NOT NULL,
						position INTEGER NOT NULL,
						createdAt INTEGER NOT NULL,
						kind TEXT NOT NULL,
						heading TEXT NOT NULL,
						rule TEXT NOT NULL,
						PRIMARY KEY (tag, revision, position)
					) STRICT, WITHOUT ROWID
				`
				yield* sql`CREATE INDEX rule_changes_by_time ON rule_changes (createdAt)`
			}),
			// The organizer's 40 tags fold into one set of mid-sized ones; a note keeps the first place its old tags gave each.
			'0008_seeded_tags': Effect.gen(function* () {
				const sql = yield* SqlClient.SqlClient
				const now = DateTime.toEpochMillis(yield* DateTime.now)
				yield* sql`CREATE TEMP TABLE folded (old TEXT PRIMARY KEY, tag TEXT NOT NULL)`
				yield* Effect.forEach(
					Record.toEntries(FOLDED),
					entry => sql`INSERT INTO folded (old, tag) VALUES (${entry[0]}, ${entry[1]})`,
					{concurrency: 1, discard: true}
				)
				yield* Effect.forEach(
					Record.toEntries(SEEDED),
					entry =>
						sql`INSERT INTO tags (name, definition, createdAt) VALUES (${entry[0]}, ${entry[1]}, ${now})
							ON CONFLICT (name) DO UPDATE SET definition = excluded.definition, createdAt = excluded.createdAt`,
					{concurrency: 1, discard: true}
				)
				yield* sql`CREATE TEMP TABLE kept AS
					SELECT noteId, coalesce(folded.tag, note_tags.tag) AS tag, min(position) AS position
					FROM note_tags LEFT JOIN folded ON folded.old = note_tags.tag
					GROUP BY noteId, coalesce(folded.tag, note_tags.tag)`
				yield* sql`DELETE FROM note_tags`
				yield* sql`INSERT INTO note_tags (noteId, tag, position) SELECT noteId, tag, position FROM kept`
				yield* sql`DELETE FROM tags WHERE name NOT IN (SELECT tag FROM note_tags) AND name NOT IN (SELECT tag FROM folded)`
				yield* sql`DELETE FROM tags WHERE name IN (SELECT old FROM folded WHERE old != tag)`
				yield* sql`DROP TABLE folded`
				yield* sql`DROP TABLE kept`
				yield* indexNotes(sql, sql`1 = 1`)
			}),
			// Every tag wears one SF Symbol; the organizer chooses a new tag's, and a tag made before this gets the stable mark for its name.
			'0009_tag_symbols': Effect.gen(function* () {
				const sql = yield* SqlClient.SqlClient
				yield* sql`ALTER TABLE tags ADD COLUMN symbol TEXT`
				yield* Effect.forEach(
					yield* SqlSchema.findAll({
						Request: Schema.Void,
						Result: Schema.Struct({name: Schema.String}),
						execute: () => sql`SELECT name FROM tags`
					})(),
					row => sql`UPDATE tags SET symbol = ${hashedSymbol(row.name)} WHERE name = ${row.name}`,
					{concurrency: 1, discard: true}
				)
			}),
			// The list already showed a refreshing note as organizing, and nothing writes the status any more.
			'0010_refreshing_status': Effect.flatMap(
				SqlClient.SqlClient,
				sql => sql`UPDATE notes SET status = 'organizing' WHERE status = 'refreshing'`
			),
			'0011_tag_changes': Effect.gen(function* () {
				const sql = yield* SqlClient.SqlClient
				yield* recordChange(sql, {event: 'UPDATE', note: 'new.noteId', table: 'note_tags', trigger: 'note_tags_update'})
				yield* indexTags(sql, sql`1`)
			}),
			'0012_read_retries': Effect.gen(function* () {
				const sql = yield* SqlClient.SqlClient
				yield* sql`ALTER TABLE notes ADD COLUMN retries INTEGER NOT NULL DEFAULT 0`
				yield* sql`ALTER TABLE notes ADD COLUMN retryAt INTEGER`
				const due = DateTime.add(yield* DateTime.now, {minutes: 10})
				yield* sql`UPDATE notes SET retryAt = ${DateTime.toEpochMillis(due)} WHERE status = 'failed'`
			}),
			'0013_picture_folders': Effect.gen(function* () {
				const sql = yield* SqlClient.SqlClient
				yield* sql`ALTER TABLE note_pictures ADD COLUMN folder TEXT`
				yield* sql`ALTER TABLE note_pictures ADD COLUMN fingerprint TEXT`
				yield* sql`CREATE INDEX picture_fingerprints ON note_pictures(fingerprint) WHERE fingerprint IS NOT NULL`
			}),
			'0014_interrupted_reads': Effect.gen(function* () {
				// The previous workflow used attempt numbers. Never replay paid work under a different execution id.
				const sql = yield* SqlClient.SqlClient
				if (Array.isReadonlyArrayEmpty(yield* sql`SELECT 1 FROM sqlite_schema WHERE name = 'cluster_messages'`)) return
				const issue = 'An update interrupted this read. Retry to finish it.'
				yield* sql`UPDATE notes SET
 issue = CASE WHEN status = 'organizing' THEN ${issue} ELSE issue END,
 rereadIssue = CASE WHEN status = 'ready' THEN ${issue} ELSE rereadIssue END,
 status = CASE WHEN status = 'organizing' THEN 'failed' ELSE status END, retryAt = NULL
 WHERE (status = 'organizing' OR (status = 'ready' AND document IS NULL AND rereadIssue IS NULL))
 AND id IN (SELECT json_extract(payload, '$.id') FROM cluster_messages
 WHERE entity_type = 'Workflow/ReadNote' AND tag = 'run' AND processed = 0)`
			}),
			// Recording what a note is matched by is not a change to it, and a unique key keeps concurrent captures to one note.
			'0015_note_identity': Effect.provideContext(
				Effect.gen(function* () {
					const sql = yield* SqlClient.SqlClient
					yield* sql`ALTER TABLE notes ADD COLUMN identity TEXT`
					const kept = yield* keptIdentities(sql)
					yield* sql`DROP TRIGGER notes_update`
					yield* Effect.forEach(kept, row => sql`UPDATE notes SET identity = ${row.identity} WHERE id = ${row.id}`, {
						concurrency: 1,
						discard: true
					})
					yield* recordChange(sql, NOTE_UPDATE)
					yield* sql`CREATE UNIQUE INDEX notes_by_identity ON notes (identity)`
				}),
				files
			),
			// A failed read keeps how its failure was classified, so Retry and the schedule stop guessing from its issue. The issues earlier releases wrote for reads that cannot succeed again and for an AI not set up are matched once here; classifying them is not a change to the note.
			'0016_failure_kinds': Effect.gen(function* () {
				const sql = yield* SqlClient.SqlClient
				yield* sql`ALTER TABLE notes ADD COLUMN failure TEXT`
				yield* sql`DROP TRIGGER notes_update`
				yield* sql`UPDATE notes SET
					failure = CASE
						WHEN issue IN ${sql.in(PERMANENT_ISSUES)} THEN 'Permanent'
						WHEN issue IN ${sql.in(UNAVAILABLE_ISSUES)} THEN 'Unavailable'
						ELSE 'Transient' END,
					retryAt = CASE WHEN issue IN ${sql.in(PERMANENT_ISSUES)} THEN NULL ELSE retryAt END
					WHERE status = 'failed'`
				yield* recordChange(sql, NOTE_UPDATE)
			}),
			// The scheduler and the rules read only small pending sets: organizing, failed retries and saves still without a document.
			'0017_scheduler_indexes': Effect.gen(function* () {
				const sql = yield* SqlClient.SqlClient
				yield* sql`CREATE INDEX notes_by_organizing ON notes (id) WHERE status = 'organizing'`
				yield* sql`CREATE INDEX notes_by_retry ON notes (retryAt, id) WHERE status = 'failed'`
				yield* sql`CREATE INDEX notes_by_unread ON notes (createdAt, id) WHERE status = 'ready' AND document IS NULL AND rereadIssue IS NULL`
			}),
			// A tag 0009 or a missing choice gave the stable mark for its name wears the topic its name or definition says; a mark the organizer chose stays.
			'0018_tag_topics': Effect.gen(function* () {
				const sql = yield* SqlClient.SqlClient
				yield* Effect.forEach(
					yield* SqlSchema.findAll({
						Request: Schema.Void,
						Result: Schema.Struct({
							definition: Schema.OptionFromNullOr(Schema.String),
							name: Schema.String,
							symbol: Schema.OptionFromNullOr(Schema.String)
						}),
						execute: () => sql`SELECT name, definition, symbol FROM tags`
					})(),
					row =>
						Option.isNone(row.symbol) || Option.contains(row.symbol, hashedSymbol(row.name))
							? sql`UPDATE tags SET symbol = ${tagSymbolOf(row.name, Option.getOrElse(row.definition, Function.constant('')))} WHERE name = ${row.name}`
							: Effect.void,
					{concurrency: 1, discard: true}
				)
			}),
			// Nothing reads what each page revision changed since the feed went, so the changes go with their index.
			'0019_drop_rule_changes': Effect.gen(function* () {
				const sql = yield* SqlClient.SqlClient
				yield* sql`DROP TABLE rule_changes`
			}),
			// A read quoted the shared words with only the stored, cleaned link taken out, so a document could open on the link itself or the query it left, as `> ?s=12`; that quote goes, and the note's change reaches every open list and reader.
			'0020_link_quotes': Effect.gen(function* () {
				const sql = yield* SqlClient.SqlClient
				const cleaned = Array.filterMap(
					yield* SqlSchema.findAll({
						Request: Schema.Void,
						Result: Schema.Struct({document: Schema.String, id: NoteId, text: Schema.String, url: Schema.String}),
						execute: () => sql`SELECT id, document, text, url FROM notes WHERE document LIKE '>%' AND url IS NOT NULL`
					})(),
					row => {
						const document = withoutLinkQuote(row.document, row)
						return document === row.document ? Result.failVoid : Result.succeed({document, id: row.id})
					}
				)
				if (Array.isReadonlyArrayEmpty(cleaned)) return
				yield* Effect.forEach(cleaned, row => sql`UPDATE notes SET document = ${row.document} WHERE id = ${row.id}`, {
					concurrency: 1,
					discard: true
				})
				yield* indexNotes(sql, sql`id IN ${sql.in(Array.map(cleaned, Struct.get('id')))}`)
			}),
			// A read of an X post kept the addresses of its photos and videos among its links, so a bare one stood under the post that shows them; each the post's own goes, and the note's change reaches every open list and reader.
			'0021_media_links': Effect.gen(function* () {
				const sql = yield* SqlClient.SqlClient
				const cleaned = Array.filterMap(
					yield* SqlSchema.findAll({
						Request: Schema.Void,
						Result: Schema.Struct({document: Schema.String, id: NoteId, url: Schema.OptionFromNullOr(Schema.String)}),
						execute: () =>
							sql`SELECT id, document, url FROM notes WHERE document LIKE '%/status/%/photo/%' OR document LIKE '%/status/%/video/%'`
					})(),
					row => {
						const document = withoutMediaLinks(row.document, Option.getOrElse(row.url, Function.constant('')))
						return document === row.document ? Result.failVoid : Result.succeed({document, id: row.id})
					}
				)
				if (Array.isReadonlyArrayEmpty(cleaned)) return
				yield* Effect.forEach(cleaned, row => sql`UPDATE notes SET document = ${row.document} WHERE id = ${row.id}`, {
					concurrency: 1,
					discard: true
				})
				yield* indexNotes(sql, sql`id IN ${sql.in(Array.map(cleaned, Struct.get('id')))}`)
			}),
			// A read of an X post put each link it names on a line of its own under it, even one its words show whole, and the external reader kept a page's menus and foot around its words; the repeated link and the site's chrome go, and the note's change reaches every open list and reader.
			'0022_reader_noise': Effect.gen(function* () {
				const sql = yield* SqlClient.SqlClient
				const cleaned = Array.filterMap(
					yield* SqlSchema.findAll({
						Request: Schema.Void,
						Result: Schema.Struct({document: Schema.String, id: NoteId, source: Schema.String}),
						execute: () => sql`SELECT id, document, source FROM notes WHERE document IS NOT NULL`
					})(),
					row => {
						const document = withoutLinkedPageChrome(
							row.source === 'X' ? withoutRepeatedLinks(row.document) : row.document
						)
						return document === row.document ? Result.failVoid : Result.succeed({document, id: row.id})
					}
				)
				if (Array.isReadonlyArrayEmpty(cleaned)) return
				yield* Effect.forEach(cleaned, row => sql`UPDATE notes SET document = ${row.document} WHERE id = ${row.id}`, {
					concurrency: 1,
					discard: true
				})
				yield* indexNotes(sql, sql`id IN ${sql.in(Array.map(cleaned, Struct.get('id')))}`)
			}),
			// A deleted note stays until its due time so Undo can bring it back. Everything reads the notes through the view, which leaves those out.
			'0023_undo_delete': Effect.gen(function* () {
				const sql = yield* SqlClient.SqlClient
				yield* sql`ALTER TABLE notes ADD COLUMN deleteAt INTEGER`
				yield* sql`ALTER TABLE notes ADD COLUMN savedAgainAs TEXT`
				yield* sql`CREATE INDEX notes_by_deletion ON notes (deleteAt) WHERE deleteAt IS NOT NULL`
				yield* sql`CREATE VIEW saved_notes AS SELECT rowid, * FROM notes WHERE deleteAt IS NULL`
			}),
			// Every note is read whole, so the texts of the reads before documents go, with what read those notes again.
			'0024_documents_only': Effect.gen(function* () {
				const sql = yield* SqlClient.SqlClient
				yield* sql`DROP INDEX notes_by_unread`
				for (const column of ['body', 'content', 'rereadIssue', 'screenText', 'topics', 'transcript']) {
					yield* sql`ALTER TABLE notes DROP COLUMN ${sql(column)}`
				}
			}),
			// A note shows its document's first picture, so the copy kept beside it goes; the start removes its file.
			'0025_drop_covers': Effect.gen(function* () {
				const sql = yield* SqlClient.SqlClient
				yield* sql`ALTER TABLE notes DROP COLUMN coverRevision`
				yield* sql`ALTER TABLE notes DROP COLUMN image`
			}),
			// Only a page as it stands is read, so each tag in use keeps its newest one.
			'0026_one_page': Effect.gen(function* () {
				const sql = yield* SqlClient.SqlClient
				yield* sql`CREATE TABLE pages (tag TEXT PRIMARY KEY, rules TEXT NOT NULL) STRICT, WITHOUT ROWID`
				yield* sql`INSERT INTO pages (tag, rules)
					SELECT tag, rules FROM page_revisions JOIN tags ON tags.name = tag
					WHERE revision = (SELECT max(revision) FROM page_revisions AS newer WHERE newer.tag = page_revisions.tag)`
				yield* sql`DROP TABLE page_revisions`
			}),
			// Each site's own icon, kept once for all its notes. Recording a note's site is not a change to it.
			'0027_site_icons': Effect.gen(function* () {
				const sql = yield* SqlClient.SqlClient
				yield* sql`CREATE TABLE site_icons (site TEXT PRIMARY KEY, icon BLOB, hash TEXT, checkedAt INTEGER NOT NULL) STRICT`
				yield* sql`ALTER TABLE notes ADD COLUMN site TEXT`
				yield* sql`CREATE INDEX notes_by_site ON notes (site)`
				yield* sql`DROP TRIGGER notes_update`
				yield* Effect.forEach(
					yield* SqlSchema.findAll({
						Request: Schema.Void,
						Result: Schema.Struct({id: NoteId, url: Schema.String}),
						execute: () => sql`SELECT id, url FROM notes WHERE url IS NOT NULL`
					})(),
					row => sql`UPDATE notes SET site = ${siteOf(row.url)} WHERE id = ${row.id}`,
					{concurrency: 1, discard: true}
				)
				yield* recordChange(sql, NOTE_UPDATE)
			}),
			// The share sheet has no Undo, so no note keeps which share brought it back.
			'0028_no_share_undo': Effect.gen(function* () {
				yield* (yield* SqlClient.SqlClient)`ALTER TABLE notes DROP COLUMN savedAgainAs`
			})
		}),
		table: 'notes_migrations'
	})
}
