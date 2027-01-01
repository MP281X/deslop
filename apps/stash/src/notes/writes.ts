import type {Cause, PlatformError, SchemaIssue} from 'effect'
import {Array, DateTime, Effect, Option, Queue, Schema, Struct, flow, pipe} from 'effect'

import {Reactivity} from 'effect/reactivity'
import type {SqlClient, SqlError} from 'effect/sql'
import {SqlModel, SqlSchema} from 'effect/sql'

import type {newNote} from './changes.ts'
import {wordsWith} from './changes.ts'
import {Note, NoteAnswer, NoteId, NoteIdentity, NoteTag, NotesError, RetiredNote, Tag} from './contract.ts'
import type {Folder, Failure, Organization} from './contract.ts'
import {indexNotes} from './indexing.ts'
import type {Staged, pictureRows} from './pictures.ts'
import type {Runs} from './runs.ts'

const CHANGED = {notes: []}

// The first three retries cover a short interruption. The last two reach past a 12-hour outage
// (13h10 in total), without paying indefinitely for a page that will never work.
export const RETRY_MINUTES = [10, 20, 40, 180, 540]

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
	return NotesError.make({cause: Option.some(cause), message: 'Stash could not reach your saves. Try again.'})
}

export const asNotesError = Effect.mapError(asStorageNotesError)

// The notes' rows and files, and what keeps them in step: the writes of a capture, an upload, a removal and each step of organizing, and the queue of notes to read.
export const noteWrites = Effect.fnUntraced(function* (
	sql: SqlClient.SqlClient,
	runs: Runs['Service'],
	pictures: ReturnType<typeof pictureRows>
) {
	function reindex(id: NoteId) {
		return indexNotes(sql, sql`id = ${id}`)
	}

	// A note written without its search row, as one seeded straight into the table, is found again from the start. The index keeps its ids in this small table too; the index itself holds every text.
	yield* indexNotes(sql, sql`rowid NOT IN (SELECT id FROM note_search_docsize)`)

	const notes = yield* SqlModel.makeRepository(Note, {idColumn: 'id', spanPrefix: 'Notes', tableName: Note.table})

	// The note a post, link, text or photo is, whichever capture brought it; of two saved before they had one name, the first.
	const findNamed = SqlSchema.findOneOption({
		Request: Schema.String,
		Result: Note,
		execute: identity => sql`SELECT notes.* FROM ${sql(NoteIdentity.table)} JOIN notes ON notes.id = noteId
			WHERE identity = ${identity} ORDER BY createdAt, id LIMIT 1`
	})
	const nameNote = SqlSchema.void({
		Request: NoteIdentity.insert,
		execute: row => sql`INSERT OR IGNORE INTO ${sql(NoteIdentity.table)} ${sql.insert(row)}`
	})
	// A short link can be pointed elsewhere between two tries. A note not read yet then lets go of all but its own link's name.
	const forgetTargets = SqlSchema.void({
		Request: Schema.Struct({id: NoteId, own: Schema.String, target: Schema.String}),
		execute: name => sql`DELETE FROM ${sql(NoteIdentity.table)}
			WHERE noteId = ${name.id} AND identity != ${name.own}
				AND NOT EXISTS (SELECT 1 FROM ${sql(NoteIdentity.table)} WHERE noteId = ${name.id} AND identity = ${name.target})`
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
	const insertNoteTags = SqlSchema.void({
		Request: Schema.NonEmptyArray(NoteTag.insert),
		execute: rows => sql`INSERT INTO ${sql(NoteTag.table)} ${sql.insert(rows)}`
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
		Request: Note.update.mapFields(Struct.pick(['author', 'document', 'id', 'lessons', 'note', 'summary', 'title'])),
		execute: row => sql`UPDATE notes SET ${sql.update(row, ['id'])}, status = 'ready', issue = NULL, failure = NULL,
			retries = 0, retryAt = NULL WHERE id = ${row.id}`
	})

	// Called in the transaction that leaves the note organizing: once it commits, its read starts, in place of one still running, and links back to this request.
	function organizeLater(id: NoteId) {
		return Effect.flatMap(Effect.option(Effect.currentSpan), request =>
			sql.afterCommit(Effect.asVoid(Queue.offer(runs.requests, {alone: false, id, onlyIfMissing: false, request})))
		)
	}

	// An unchanged share must never restart work. Explicit Retry can still reopen a failed read.
	const share = Effect.fnUntraced(function* (saved: Note, capture: {readonly id: NoteId; readonly text: string}) {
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

	// What the organizer made of a note, filed under its tags.
	const settle = Effect.fnUntraced(function* (
		read: {author: Option.Option<string>; document: Option.Option<string>; id: NoteId},
		organization: Organization
	) {
		yield* sql`DELETE FROM ${sql(NoteTag.table)} WHERE noteId = ${read.id}`
		yield* Array.match(organization.tags, {
			onEmpty: () => Effect.void,
			onNonEmpty: tags => insertNoteTags(Array.map(tags, (tag, position) => ({noteId: read.id, position, tag})))
		})
		yield* updateRead({
			...Struct.pick(organization, ['summary', 'title']),
			...Struct.pick(read, ['author', 'document', 'id']),
			lessons: Option.some(organization.lessons),
			note: Option.some(organization.note)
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
		// A handled failure gives back the crash reservation; only the scheduler consumes the next try.
		fail: Effect.fnUntraced(
			function* (note: Note, end: {failure: Failure; issue: string}) {
				const now = yield* DateTime.now
				const retryAt = yield* Schema.encodeEffect(Note.fields.retryAt)(
					Option.map(
						end.failure === 'Permanent' ? Option.none<number>() : Array.get(RETRY_MINUTES, note.retries),
						minutes => DateTime.add(now, {minutes})
					)
				)
				yield* sql`UPDATE notes SET status = 'failed', issue = ${end.issue}, failure = ${end.failure},
					retries = ${note.retries}, retryAt = ${retryAt}
					WHERE id = ${note.id} AND status = 'organizing' AND text = ${note.text}`
			},
			Reactivity.mutation(CHANGED),
			asNotesError
		),
		findNamed,
		findNote,
		forgetTargets,
		// The first pictures of a note being read for the first time.
		illustrate: (note: Note, staged: Option.Option<Staged>) =>
			pictures.replace(note, staged).pipe(sql.withTransaction, Reactivity.mutation(CHANGED), asNotesError),
		// A new note is searchable and waits to be read from the transaction that saves it.
		insertNote: Effect.fnUntraced(function* (note: ReturnType<typeof newNote>, identity: string) {
			return yield* Note.insert.makeEffect(note).pipe(
				Effect.flatMap(notes.insert),
				Effect.tap(() => nameNote({identity, noteId: note.id})),
				Effect.tap(() => reindex(note.id)),
				Effect.tap(() => organizeLater(note.id)),
				Reactivity.mutation(CHANGED)
			)
		}),
		// A note that turned out to be another one: whatever led to it leads there, a late resend of its capture too.
		join: Effect.fnUntraced(function* (note: Note, into: Note) {
			yield* share(into, note)
			// It opens at the address shared first, and stands where that share did.
			yield* sql`UPDATE notes SET createdAt = earlier.createdAt, openUrl = earlier.openUrl FROM notes earlier
				WHERE notes.id = ${into.id} AND earlier.id = ${note.id}
					AND (earlier.createdAt, earlier.rowid) < (notes.createdAt, notes.rowid)`
			// A name both have goes with the note.
			yield* sql`UPDATE OR IGNORE ${sql(NoteIdentity.table)} SET noteId = ${into.id} WHERE noteId = ${note.id}`
			yield* sql`UPDATE ${sql(RetiredNote.table)} SET mergedInto = ${into.id} WHERE mergedInto = ${note.id}`
			yield* notes.delete(note.id)
			yield* retire({id: note.id, mergedInto: Option.some(into.id)})
		}, Reactivity.mutation(CHANGED)),
		listTags,
		nameNote,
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
		share
	}
})
