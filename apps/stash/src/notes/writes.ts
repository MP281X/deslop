import type {Cause, PlatformError, SchemaIssue} from 'effect'
import {Array, Clock, DateTime, Effect, Option, Queue, Schema, Struct, flow, pipe} from 'effect'

import {Reactivity} from 'effect/reactivity'
import type {SqlClient, SqlError} from 'effect/sql'
import {SqlModel, SqlSchema} from 'effect/sql'

import type {newNote} from './changes.ts'
import {wordsWith} from './changes.ts'
import {Note, NoteAnswer, NoteId, NoteTag, NotesError, RetiredNote, Tag} from './contract.ts'
import type {Folder, Capture, Failure, Organization} from './contract.ts'
import {indexNotes} from './migrations.ts'
import type {Staged} from './pictures.ts'
import {pictureRows} from './pictures.ts'
import type {Runs} from './runs.ts'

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
export const noteWrites = Effect.fnUntraced(function* (sql: SqlClient.SqlClient, runs: Runs['Service']) {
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
	// Every tag, those Stash starts with first.
	const listTags = SqlSchema.findAll({
		Request: Schema.Void,
		Result: Tag,
		execute: () => sql`SELECT * FROM ${sql(Tag.table)} ORDER BY rowid`
	})
	const pictures = pictureRows(sql)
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

	const findNote = flow(
		SqlSchema.findOneOption({
			Request: NoteId,
			Result: Note,
			execute: id => sql`SELECT * FROM ${sql(Note.table)} WHERE id = ${id}`
		}),
		asNotesError
	)
	// Read from the start again: the scheduler's try is counted, any other counts anew.
	function restart(id: NoteId, options: {readonly counted: boolean}) {
		return sql`UPDATE notes SET status = 'organizing', issue = NULL, failure = NULL, retryAt = NULL,
			retries = CASE WHEN ${options.counted ? 1 : 0} THEN retries + 1 ELSE 0 END WHERE id = ${id}`
	}
	const updateRead = SqlSchema.void({
		Request: Note.update.mapFields(
			Struct.pick(['author', 'document', 'id', 'lessons', 'note', 'readAt', 'summary', 'title'])
		),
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

	// What the organizer made of a note, filed under its tags. Its rules wait for the pages of those to take them.
	const settle = Effect.fnUntraced(function* (
		read: {author: Option.Option<string>; document: Option.Option<string>; id: NoteId},
		organization: Organization
	) {
		const readAt = yield* asNotesError(nextReadAt)
		yield* sql`DELETE FROM ${sql(NoteTag.table)} WHERE noteId = ${read.id}`
		yield* Array.match(organization.tags, {
			onEmpty: () => Effect.void,
			onNonEmpty: tags => insertNoteTags(Array.map(tags, (tag, position) => ({noteId: read.id, position, tag})))
		})
		yield* updateRead({
			...Struct.pick(organization, ['summary', 'title']),
			...Struct.pick(read, ['author', 'document', 'id']),
			lessons: Option.some(organization.lessons),
			note: Option.some(organization.note),
			readAt: Option.some(readAt)
		})
		yield* reindex(read.id)
		// Saved, the note needs none of the answers it was made from.
		yield* sql`DELETE FROM ${sql(NoteAnswer.table)} WHERE noteId = ${read.id}`
	})

	// The note read whole: its document, pictures and tags land together, after which its old pictures, whose folder this answers, go.
	const writeRead = Effect.fnUntraced(function* (
		id: NoteId,
		input: {
			author: Option.Option<string>
			document: string
			organization: Organization
			pictures: Option.Option<Staged>
			text: string
		}
	) {
		const note = Option.getOrUndefined(yield* findNote(id))
		// Its words are all that can have changed since then, and that change asked for a read of its own while it waited.
		if (note?.text !== input.text) return Option.none<Folder>()
		// A shared photo is kept only once, so a read never replaces it.
		const previous = yield* Option.isSome(note.file) ? Effect.succeedNone : pictures.replace(note, input.pictures)
		yield* settle(
			{author: Option.orElse(input.author, () => note.author), document: Option.some(input.document), id},
			input.organization
		)
		return previous
	}, Reactivity.mutation(CHANGED))

	// The note of one read before Stash wrote any, its page as it was. One read again or deleted meanwhile is left alone.
	const writeAgain = Effect.fnUntraced(function* (
		id: NoteId,
		input: {organization: Organization; shapes: readonly Option.Option<number>[]}
	) {
		const note = Option.getOrUndefined(yield* findNote(id))
		if (note?.status !== 'ready' || Option.isSome(note.note)) return
		yield* pictures.measure(id, input.shapes)
		yield* settle(note, input.organization)
	}, Reactivity.mutation(CHANGED))

	return {
		// A note being read for the first time goes by its page's own title until it has one of the AI's.
		entitle: Effect.fnUntraced(
			function* (id: NoteId, title: string) {
				yield* sql`UPDATE notes SET title = ${title} WHERE id = ${id} AND status = 'organizing'`
				yield* reindex(id)
			},
			sql.withTransaction,
			Reactivity.mutation(CHANGED),
			asNotesError
		),
		// The end of a run that failed, unless the note changed or was read since it started. It is asked again after ten minutes, then twenty and forty, and never where asking cannot help.
		fail: Effect.fnUntraced(
			function* (id: NoteId, end: {failure: Failure; issue: string}, text: string) {
				const now = yield* Clock.currentTimeMillis
				yield* sql`
				UPDATE notes SET status = 'failed', issue = ${end.issue}, failure = ${end.failure}, retryAt =
					CASE WHEN ${end.failure} != 'Permanent' AND retries < 3 THEN ${now} + (600000 << retries) END
				WHERE id = ${id} AND status = 'organizing' AND text = ${text}
			`
			},
			Reactivity.mutation(CHANGED),
			asNotesError
		),
		findNote,
		findSaved,
		// The first pictures of a note being read for the first time.
		illustrate: (note: Note, staged: Option.Option<Staged>) =>
			pictures.replace(note, staged).pipe(sql.withTransaction, Reactivity.mutation(CHANGED), asNotesError),
		// A new note is searchable and waits to be read from the transaction that saves it.
		insertNote: Effect.fnUntraced(function* (note: ReturnType<typeof newNote>) {
			return yield* Note.insert.makeEffect(note).pipe(
				Effect.flatMap(notes.insert),
				Effect.tap(() => reindex(note.id)),
				Effect.tap(() => organizeLater(note.id)),
				Reactivity.mutation(CHANGED)
			)
		}),
		// An old note the AI could not write keeps what it has; after three times it is left so.
		leaveUnwritten: Effect.fnUntraced(function* (id: NoteId) {
			yield* sql`UPDATE notes SET retries = retries + 1 WHERE id = ${id} AND status = 'ready' AND note IS NULL`
		}, Reactivity.mutation(CHANGED)),
		listTags,
		pictures,
		// The note read whole lands together or not at all, and watchers hear of it once it commits; a note removed meanwhile stays removed.
		read: (id: NoteId, input: Parameters<typeof writeRead>[1]) =>
			pipe(writeRead(id, input), sql.withTransaction, asNotesError),
		// The id stays retired, so a late resend of its capture cannot bring the note back.
		remove: (id: NoteId) =>
			notes.delete(id).pipe(Effect.andThen(retire({id, mergedInto: Option.none()})), Reactivity.mutation(CHANGED)),
		retire,
		retired,
		// The scheduler's own try counts.
		retry: Effect.fnUntraced(function* (id: NoteId, options: {readonly counted: boolean}) {
			if (Option.getOrUndefined(yield* findNote(id))?.status !== 'failed') return
			yield* restart(id, options)
			yield* organizeLater(id)
		}, Reactivity.mutation(CHANGED)),
		rewrite: (id: NoteId, input: Parameters<typeof writeAgain>[1]) =>
			pipe(writeAgain(id, input), sql.withTransaction, asNotesError),
		share
	}
})
