import type {Cause, PlatformError, SchemaIssue} from 'effect'
import {Array, Clock, DateTime, Effect, Option, Predicate, Queue, Schema, Struct, pipe} from 'effect'

import {Reactivity} from 'effect/reactivity'
import type {SqlClient, SqlError} from 'effect/sql'
import {SqlModel, SqlSchema} from 'effect/sql'

import type {newNote} from './changes.ts'
import {wordsWith} from './changes.ts'
import {
	NamedTag,
	Note,
	NoteAnswer,
	NoteId,
	NoteTag,
	NotesError,
	RetiredNote,
	Source,
	Tag,
	TagEntry
} from './contract.ts'
import type {Capture, Failure, Organization} from './contract.ts'
import {indexNotes} from './migrations.ts'
import type {Folder, Staged} from './pictures.ts'
import {pictureRows} from './pictures.ts'
import type {Runs} from './runs.ts'

import {reconcileOrganization} from '#tags/tags.ts'

const CHANGED = {notes: []}

export function asStorageNotesError(
	cause:
		| SqlError.SqlError
		| Schema.SchemaError
		| SchemaIssue.Issue
		| PlatformError.PlatformError
		| Cause.NoSuchElementError
		| NotesError
) {
	// A NotesError already says what happened, such as a deleted note's retired id.
	if (Schema.is(NotesError)(cause)) return cause
	return NotesError.make({cause: Option.some(cause), message: 'The notes or their files could not be read or written.'})
}

export const asNotesError = Effect.mapError(asStorageNotesError)

// The notes' rows and files, and what keeps them in step: the writes of a capture, an upload, a removal and each step of organizing, and the queue of notes to read.
export const noteWrites = Effect.fn('Writes.noteWrites')(function* (sql: SqlClient.SqlClient, runs: Runs['Service']) {
	function reindex(id: NoteId) {
		return indexNotes(sql, sql`id = ${id}`)
	}

	// A note written without its search row, as one seeded straight into the table, is found again from the start. The index keeps its ids in this small table too; the index itself holds every text.
	yield* indexNotes(sql, sql`rowid NOT IN (SELECT id FROM note_search_docsize)`)

	const notes = yield* SqlModel.makeRepository(Note, {idColumn: 'id', spanPrefix: 'Notes', tableName: Note.table})

	// The note a capture resends or repeats: one post, link, text or photo is one note, whichever id brought it.
	const findSaved = SqlSchema.findOneOption({
		Request: Schema.Struct({id: NoteId, identity: Schema.String}),
		Result: Note,
		execute: request => sql`
				SELECT * FROM notes WHERE id = ${request.id} OR identity = ${request.identity}
				ORDER BY id = ${request.id} DESC
				LIMIT 1
			`
	})
	// The newest note matching optional source and tag filters, ordered as the list orders notes.
	const findLatest = SqlSchema.findOneOption({
		Request: Schema.Struct({source: Schema.Option(Source), tag: Schema.Option(Schema.String)}),
		Result: Note,
		execute: request => sql`
				SELECT * FROM notes
				WHERE ${sql.and([
					sql`1`,
					...Array.map(Option.toArray(request.source), source => sql`source = ${source}`),
					...Array.map(
						Option.toArray(request.tag),
						tag => sql`EXISTS (SELECT 1 FROM note_tags WHERE noteId = notes.id AND tag = ${tag})`
					)
				])}
				ORDER BY createdAt DESC, id DESC
				LIMIT 1
			`
	})
	// The note a used capture id leads to: its own that was deleted, or one it repeated, which may be deleted since.
	const retired = SqlSchema.findOneOption({
		Request: NoteId,
		Result: Schema.Struct({into: Schema.OptionFromNullOr(NoteId)}),
		execute: id => sql`SELECT notes.id AS "into" FROM ${sql(RetiredNote.table)} LEFT JOIN notes ON notes.id = mergedInto
			WHERE retired_notes.id = ${id}`
	})
	const retire = SqlSchema.void({
		Request: RetiredNote.insert,
		execute: row => sql`INSERT OR REPLACE INTO ${sql(RetiredNote.table)} ${sql.insert(row)}`
	})
	// Tags in use, most used first, with their definitions.
	const listTagEntries = SqlSchema.findAll({
		Request: Schema.Void,
		Result: TagEntry,
		execute: () => sql`
				SELECT tags.name, tags.definition, count(*) AS count
				FROM note_tags JOIN tags ON tags.name = note_tags.tag JOIN notes ON notes.id = note_tags.noteId
				GROUP BY tags.name
				ORDER BY count DESC, tags.name
			`
	})
	// A tag keeps the definition it was first given; one first used without a definition takes the next it is given. A new tag is born now, which its grace before folding counts from.
	const defineTags = SqlSchema.void({
		Request: Schema.Struct({createdAt: Schema.DateTimeUtcFromMillis, tags: Schema.NonEmptyArray(NamedTag)}),
		execute: request => sql`
				INSERT INTO ${sql(Tag.table)} ${sql.insert(Array.map(request.tags, tag => ({...tag, createdAt: request.createdAt})))}
				ON CONFLICT (name) DO UPDATE SET definition = coalesce(definition, excluded.definition)
			`
	})
	const pictures = pictureRows(sql)
	const revision = SqlSchema.findOneOption({
		Request: NoteId,
		Result: Schema.Struct({version: Schema.Int}),
		execute: id => sql`SELECT version FROM note_changes WHERE id = ${id}`
	})
	const current = Effect.fnUntraced(function* (id: NoteId, version: number) {
		return Option.exists(yield* asNotesError(revision(id)), row => row.version === version)
	})
	const insertNoteTags = SqlSchema.void({
		Request: Schema.NonEmptyArray(NoteTag.insert),
		execute: rows => sql`INSERT INTO ${sql(NoteTag.table)} ${sql.insert(rows)}`
	})
	// Pages take the lessons read after their last write. A read stamped inside its own transaction, later than every read already stored, cannot land behind a page that has moved on.
	const latestRead = SqlSchema.findOne({
		Request: Schema.Void,
		Result: Schema.Struct({readAt: Schema.OptionFromNullOr(Schema.DateTimeUtcFromMillis)}),
		execute: () =>
			sql`SELECT max(stamp) AS readAt FROM (SELECT max(readAt) AS stamp FROM notes UNION ALL SELECT max(writtenAt) FROM tags)`
	})
	const nextReadAt = Effect.gen(function* () {
		const now = yield* DateTime.now
		const last = (yield* latestRead()).readAt
		if (Option.isNone(last)) return now
		return DateTime.max(now, DateTime.add(last.value, {milliseconds: 1}))
	})
	const deleteNoteTags = SqlSchema.void({
		Request: NoteId,
		execute: id => sql`DELETE FROM ${sql(NoteTag.table)} WHERE noteId = ${id}`
	})

	function findNote(id: NoteId) {
		return notes.findById(id).pipe(Effect.catchNoSuchElement, asNotesError)
	}
	// Read from the start again: the scheduler's try is counted, any other counts anew.
	function restart(id: NoteId, options: {readonly counted: boolean}) {
		return sql`UPDATE notes SET status = 'organizing', issue = NULL, failure = NULL, retryAt = NULL,
			retries = CASE WHEN ${options.counted ? 1 : 0} THEN retries + 1 ELSE 0 END WHERE id = ${id}`
	}
	const updateRead = SqlSchema.void({
		Request: Note.update.mapFields(Struct.pick(['author', 'document', 'id', 'lessons', 'readAt', 'summary', 'title'])),
		execute: row => sql`UPDATE notes SET ${sql.update(row, ['id'])}, status = 'ready', issue = NULL, failure = NULL,
			retries = 0, retryAt = NULL WHERE id = ${row.id}`
	})

	// Called in the transaction that leaves the note organizing: once it commits, its read starts, in place of one still running, and links back to this request.
	function organizeLater(id: NoteId) {
		return Effect.flatMap(Effect.option(Effect.currentSpan), request =>
			sql.afterCommit(Effect.asVoid(Queue.offer(runs.requests, {id, onlyIfMissing: false, request})))
		)
	}

	// An unchanged share must never restart work. Explicit Retry can still reopen a failed read.
	const share = Effect.fnUntraced(function* (saved: Note, capture: Capture) {
		if (saved.id === capture.id) return false
		const words = wordsWith(saved.text, capture.text)
		if (Option.isNone(words)) return false
		yield* sql`UPDATE notes SET text = ${words.value} WHERE id = ${saved.id}`
		yield* reindex(saved.id)
		if (saved.status !== 'ready') {
			yield* restart(saved.id, {counted: false})
			yield* organizeLater(saved.id)
		}
		return true
	}, Reactivity.mutation(CHANGED))

	// The note read whole: its document, pictures, tags and their definitions land together, after which its old pictures, whose folder this answers, go.
	const writeRead = Effect.fnUntraced(function* (
		id: NoteId,
		input: {
			author: Option.Option<string>
			document: string
			organization: Organization
			pictures: Option.Option<Staged>
			version: number
		}
	) {
		const note = Option.getOrUndefined(yield* findNote(id))
		if (Predicate.isUndefined(note) || !(yield* current(id, input.version))) return Option.none<Folder>()
		const readAt = yield* asNotesError(nextReadAt)
		const found = reconcileOrganization(input.organization, Array.map(yield* listTagEntries(), Struct.get('name')))
		yield* deleteNoteTags(id)
		yield* Array.match(found.tags, {
			onEmpty: () => Effect.void,
			onNonEmpty: tags =>
				Effect.andThen(
					defineTags({createdAt: readAt, tags}),
					insertNoteTags(Array.map(tags, (entry, position) => ({noteId: id, position, tag: entry.name})))
				)
		})
		const previous = yield* pictures.replace(note, input.pictures)
		yield* updateRead({
			author: Option.orElse(input.author, () => note.author),
			document: Option.some(input.document),
			id,
			lessons: Option.some(input.organization.lessons),
			readAt: Option.some(readAt),
			summary: input.organization.summary,
			title: input.organization.title
		})
		yield* reindex(id)
		// Saved, the note needs none of the answers it was made from.
		yield* sql`DELETE FROM ${sql(NoteAnswer.table)} WHERE noteId = ${id}`
		return previous
	}, Reactivity.mutation(CHANGED))

	return {
		// The end of a run that failed, unless the note changed since it started. It is asked again after ten minutes, then twenty and forty, and never where asking cannot help.
		fail: Effect.fnUntraced(
			function* (id: NoteId, end: {failure: Failure; issue: string}, version: number) {
				const now = yield* Clock.currentTimeMillis
				yield* sql`
				UPDATE notes SET status = 'failed', issue = ${end.issue}, failure = ${end.failure}, retryAt =
					CASE WHEN ${end.failure} != 'Permanent' AND retries < 3 THEN ${now} + (600000 << retries) END
				WHERE id = ${id} AND ${version} = (SELECT version FROM note_changes WHERE id = ${id})
			`
			},
			Reactivity.mutation(CHANGED),
			asNotesError
		),
		findLatest,
		findNote,
		findSaved,
		// A new note is searchable and waits to be read from the transaction that saves it.
		insertNote: Effect.fnUntraced(function* (note: ReturnType<typeof newNote>) {
			return yield* Note.insert.makeEffect(note).pipe(
				Effect.flatMap(notes.insert),
				Effect.tap(() => reindex(note.id)),
				Effect.tap(() => organizeLater(note.id)),
				Reactivity.mutation(CHANGED)
			)
		}),
		listTagEntries,
		pictures,
		// The note read whole lands together or not at all, and watchers hear of it once it commits; a note removed meanwhile stays removed.
		read: (id: NoteId, input: Parameters<typeof writeRead>[1]) =>
			pipe(writeRead(id, input), sql.withTransaction, asNotesError),
		// The id stays retired, so a late resend of its capture cannot bring the note back.
		remove: (id: NoteId) =>
			notes.delete(id).pipe(Effect.andThen(retire({id, mergedInto: Option.none()})), Reactivity.mutation(CHANGED)),
		retire,
		retired,
		// With a version it is the scheduler's own try, which counts and gives way to any change since.
		retry: Effect.fnUntraced(function* (id: NoteId, version: Option.Option<number>) {
			if (Option.isSome(version) && !(yield* current(id, version.value))) return
			if (Option.getOrUndefined(yield* findNote(id))?.status !== 'failed') return
			yield* restart(id, {counted: Option.isSome(version)})
			yield* organizeLater(id)
		}, Reactivity.mutation(CHANGED)),
		revision: Effect.fnUntraced(function* (id: NoteId) {
			return yield* revision(id).pipe(
				Effect.flatMap(Effect.fromOption),
				Effect.map(Struct.get('version')),
				asNotesError
			)
		}),
		share
	}
})
