import {Effect, Option, Schema, String, pipe} from 'effect'

import {SqlClient, SqlSchema} from 'effect/sql'

import {NoteId} from './contract.ts'
import {indexNotes} from './indexing.ts'
import {captureKey, captureUrl, isShortLink, targetKey} from './shared.ts'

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

export const migrations = {
	'0038_baseline': Effect.gen(function* () {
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
				retries INTEGER NOT NULL DEFAULT 0,
				retryAt INTEGER,
				identity TEXT,
				failure TEXT,
				site TEXT,
				text TEXT NOT NULL DEFAULT '',
				lessons TEXT,
				note TEXT,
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
				shape REAL,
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
				definition TEXT NOT NULL,
				symbol TEXT NOT NULL
			) STRICT
		`
		yield* sql`INSERT INTO tags ${sql.insert(WIDE)}`
		yield* sql`
			CREATE TABLE note_tags (
				noteId TEXT NOT NULL REFERENCES notes (id) ON DELETE CASCADE,
				tag TEXT NOT NULL REFERENCES tags (name),
				position INTEGER NOT NULL,
				PRIMARY KEY (noteId, tag)
			) STRICT, WITHOUT ROWID
		`
		yield* sql`CREATE INDEX note_tags_by_tag ON note_tags (tag)`
		yield* sql`CREATE TABLE page_order (tag TEXT PRIMARY KEY REFERENCES tags(name), places TEXT NOT NULL) STRICT, WITHOUT ROWID`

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

		yield* sql`CREATE VIRTUAL TABLE note_search USING fts5(title, summary, rules, note, tags, post, tokenize = 'porter unicode61')`
		yield* sql`CREATE TRIGGER notes_delete AFTER DELETE ON notes BEGIN
			DELETE FROM note_search WHERE rowid = old.rowid;
		END`
	}),
	// Every link that leads to a note finds it, in place of the one it was saved by.
	'0039_identities': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`CREATE TABLE note_identities (
			identity TEXT NOT NULL,
			noteId TEXT NOT NULL REFERENCES notes (id) ON DELETE CASCADE,
			PRIMARY KEY (identity, noteId)
		) STRICT, WITHOUT ROWID`
		yield* sql`CREATE INDEX note_identities_by_note ON note_identities (noteId)`
		const saved = SqlSchema.findAll({
			Request: Schema.Void,
			Result: Schema.Struct({
				document: Schema.OptionFromNullOr(Schema.String),
				id: NoteId,
				identity: Schema.OptionFromNullOr(Schema.String),
				text: Schema.String,
				url: Schema.OptionFromNullOr(Schema.String)
			}),
			execute: () => sql`SELECT id, identity, text, url, document FROM notes`
		})
		for (const note of yield* saved()) {
			const identities = Option.match(note.url, {
				// Words and photos keep the key they have.
				onNone: () => Option.toArray(note.identity),
				onSome: url => [
					captureKey(note.text),
					// The post its link led to, on some, and on others its link without the dot that ended its query, which is another page.
					...(captureUrl(note.text) === `${url}.` ? [] : [captureKey(url)]),
					// The post its short link led to stands under the title.
					...pipe(
						note.document,
						Option.filter(() => isShortLink(new URL(url))),
						Option.flatMap(String.match(/^# .*\n\n(?:.* · )?(?<link>https?:\/\/\S+)$/mu)),
						Option.flatMap(found => Option.fromUndefinedOr(found.groups?.['link'])),
						Option.flatMap(targetKey),
						Option.toArray
					)
				]
			})
			for (const identity of identities) {
				yield* sql`INSERT OR IGNORE INTO note_identities ${sql.insert({identity, noteId: note.id})}`
			}
		}
		// A note saved before this never joins another, not even one still to be read.
		yield* sql`ALTER TABLE notes ADD COLUMN standsAlone INTEGER NOT NULL DEFAULT 0`
		yield* sql`UPDATE notes SET standsAlone = 1`
		yield* sql`DROP INDEX notes_by_identity`
		yield* sql`ALTER TABLE notes DROP COLUMN identity`
	}),
	// Search long transcripts once, not again for every field boost and possible spelling.
	'0040_search': Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		yield* sql`DROP TRIGGER notes_delete`
		yield* sql`DROP TABLE note_search`
		yield* sql`CREATE VIRTUAL TABLE note_search USING fts5(title, summary, rules, note, tags, byline, prefix = '3 4')`
		yield* sql`CREATE VIRTUAL TABLE note_posts USING fts5(title, summary, rules, note, tags, byline, post, tokenize = 'porter unicode61')`
		yield* sql`CREATE TABLE note_words (hit INTEGER, tagged INTEGER, word TEXT, PRIMARY KEY (hit, tagged, word)) STRICT, WITHOUT ROWID`
		yield* sql`CREATE INDEX note_words_by_word ON note_words (word)`
		// A spelling and its single-letter deletions, once per distinct word, not per document.
		yield* sql`CREATE TABLE note_guesses (fragment TEXT, word TEXT, PRIMARY KEY (fragment, word)) STRICT, WITHOUT ROWID`
		yield* sql`CREATE INDEX guesses_by_word ON note_guesses (word)`
		yield* sql`CREATE TRIGGER words_insert AFTER INSERT ON note_words
			WHEN NOT EXISTS (SELECT 1 FROM note_guesses WHERE word = new.word) BEGIN
			INSERT OR IGNORE INTO note_guesses
				WITH RECURSIVE spelling(text) AS (
					SELECT new.word UNION SELECT substr(new.word, 1, length(new.word)-1) WHERE new.word LIKE '%s'
				), position(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM position WHERE i < length(new.word))
				SELECT new.word, new.word UNION ALL
				SELECT substr(text, 1, i-1) || substr(text, i+1), new.word FROM spelling, position;
		END`
		yield* sql`CREATE TRIGGER words_delete AFTER DELETE ON note_words
			WHEN NOT EXISTS (SELECT 1 FROM note_words WHERE word = old.word) BEGIN
			DELETE FROM note_guesses WHERE word = old.word;
		END`
		yield* sql`CREATE TRIGGER notes_delete AFTER DELETE ON notes BEGIN
			DELETE FROM note_words WHERE hit = old.rowid;
			DELETE FROM note_posts WHERE rowid = old.rowid;
			DELETE FROM note_search WHERE rowid = old.rowid;
		END`
		// One post at a time: an entire linked document can be several MB.
		const rows = yield* SqlSchema.findAll({
			Request: Schema.Void,
			Result: Schema.Struct({rowid: Schema.Int}),
			execute: () => sql`SELECT rowid FROM notes`
		})()
		for (const row of rows) yield* indexNotes(sql, sql`rowid = ${row.rowid}`)
	})
}
