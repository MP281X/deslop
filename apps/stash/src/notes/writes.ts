import type {Cause, PlatformError, SchemaIssue, DateTime} from 'effect'
import {Array, Duration, Effect, Function, Match, Option, Predicate, Schedule, Schema, Struct, pipe} from 'effect'

import {Reactivity} from 'effect/reactivity'
import type {SqlClient} from 'effect/sql'
import {SqlError, SqlModel, SqlSchema} from 'effect/sql'

import type {UserId} from '@deslop/runtime/shared/auth'

import type {newNote} from './changes.ts'
import {changeNote} from './changes.ts'
import {
	ImageType,
	NamedTag,
	Note,
	NoteChange,
	NoteId,
	NotePicture,
	NoteTag,
	NotesError,
	RetiredNote,
	Tag,
	TagEntry
} from './contract.ts'
import type {Capture, CaptureLocation, Organization} from './contract.ts'
import {indexNotes} from './migrations.ts'
import {retirement} from './retirement.ts'
import type {Runs} from './runs.ts'

import {reconcileOrganization} from '#tags/tags.ts'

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
	return NotesError.make({
		cause: Option.some(cause),
		message: 'The notes or their files could not be read or written.',
		reason: Option.none()
	})
}

export const asNotesError = Effect.mapError(asStorageNotesError)

function detailKeys(id: NoteId) {
	return {noteDetail: [id], notes: []}
}

// SQLite waits its busy timeout for the write lock before it reports the database locked, so a retryable SQL error, wrapped or not, is a database still busy; any other storage failure is not helped by waiting.
function busy(error: NotesError | SqlError.SqlError | Schema.SchemaError) {
	const cause = Predicate.isTagged(error, 'NotesError')
		? Option.getOrElse(error.cause, Function.constant(error))
		: error
	return SqlError.isSqlError(cause) && cause.isRetryable
}

const patiently = Schedule.max([
	Schedule.modifyDelay(Schedule.exponential('1 second'), step =>
		Effect.succeed(Duration.min(step.duration, Duration.seconds(30)))
	),
	Schedule.during('1 hour')
])

// What a provider answered, or the end of a run, is tried again with a growing pause for an hour: dropping it would ask the provider, and charge, again, and a database still busy after an hour is stuck, not slow. A stop or a removal interrupts the wait.
function untilStored<A, E extends NotesError | SqlError.SqlError | Schema.SchemaError, R>(
	write: Effect.Effect<A, E, R>
) {
	return Effect.retry(write, {schedule: patiently, while: busy})
}

// The notes' rows and files, and what keeps them in step: the writes of a capture, an upload, a removal and each step of organizing, and the state that lets a run and a request take turns.
export const noteWrites = Effect.fn('Writes.noteWrites')(function* (
	sql: SqlClient.SqlClient,
	runs: Runs['Service'],
	reactivity: Reactivity.Reactivity
) {
	function reindex(id: NoteId) {
		return indexNotes(sql, sql`id = ${id}`)
	}

	const notes = yield* SqlModel.makeRepository(Note, {idColumn: 'id', spanPrefix: 'Notes', tableName: Note.table})

	// Locally canonical links join immediately; shortened links join after background resolution.
	const findSaved = SqlSchema.findOneOption({
		Request: Schema.Struct({id: NoteId, url: Schema.OptionFromNullOr(Schema.String)}),
		Result: Note,
		execute: request => sql`
				SELECT * FROM notes WHERE id = ${request.id} OR url = ${request.url}
				ORDER BY id = ${request.id} DESC
				LIMIT 1
			`
	})
	const findResolved = SqlSchema.findOneOption({
		Request: Schema.Struct({id: NoteId, url: Schema.String}),
		Result: Note,
		execute: request => sql`
				SELECT * FROM notes WHERE id != ${request.id} AND url = ${request.url}
				ORDER BY createdAt, id LIMIT 1
			`
	})
	const retired = retirement(sql)
	const retire = SqlSchema.void({
		Request: RetiredNote.insert,
		execute: row => sql`INSERT OR REPLACE INTO ${sql(RetiredNote.table)} ${sql.insert(row)}`
	})
	// Tags in use, most used first, with their definitions.
	const listTagEntries = SqlSchema.findAll({
		Request: Schema.Void,
		Result: TagEntry,
		execute: () => sql`
				SELECT tags.name, tags.definition, tags.symbol, count(*) AS count
				FROM note_tags JOIN tags ON tags.name = note_tags.tag
				GROUP BY tags.name
				ORDER BY count DESC, tags.name
			`
	})
	// A tag keeps the definition it was first given; one first used without a definition takes the next it is given. A new tag is born now, which its grace before folding counts from.
	const defineTags = SqlSchema.void({
		Request: Schema.Struct({createdAt: Schema.DateTimeUtcFromMillis, tags: Schema.NonEmptyArray(NamedTag)}),
		execute: request => sql`
				INSERT INTO ${sql(Tag.table)} ${sql.insert(Array.map(request.tags, tag => ({...tag, createdAt: request.createdAt})))}
				ON CONFLICT (name) DO UPDATE SET definition = coalesce(definition, excluded.definition),
				symbol = coalesce(symbol, excluded.symbol)
			`
	})
	const deletePictures = SqlSchema.void({
		Request: NoteId,
		execute: id => sql`DELETE FROM ${sql(NotePicture.table)} WHERE noteId = ${id}`
	})
	const pictureType = SqlSchema.findOneOption({
		Request: Schema.Struct({noteId: NoteId, position: Schema.Int}),
		Result: Schema.Struct({type: ImageType}),
		execute: request =>
			sql`SELECT type FROM ${sql(NotePicture.table)} WHERE noteId = ${request.noteId} AND position = ${request.position}`
	})
	const insertPictures = SqlSchema.void({
		Request: Schema.NonEmptyArray(Schema.Struct({noteId: NoteId, position: Schema.Int, type: ImageType})),
		execute: rows => sql`INSERT INTO ${sql(NotePicture.table)} ${sql.insert(rows)}`
	})
	const insertNoteTags = SqlSchema.void({
		Request: Schema.NonEmptyArray(NoteTag.insert),
		execute: rows => sql`INSERT INTO ${sql(NoteTag.table)} ${sql.insert(rows)}`
	})
	const deleteNoteTags = SqlSchema.void({
		Request: NoteId,
		execute: id => sql`DELETE FROM ${sql(NoteTag.table)} WHERE noteId = ${id}`
	})

	function findNote(id: NoteId) {
		return notes.findById(id).pipe(Effect.catchNoSuchElement, asNotesError)
	}

	// Store a transition against the note the caller reread inside its write transaction, so an intervening change survives and a note removed meanwhile stays removed.
	function storeChange(note: Note, update: NoteChange) {
		return pipe(
			Match.value(changeNote(note, update)),
			Match.tag('Unchanged', () => Effect.succeed(false)),
			// The id stays retired, so a late resend of its capture cannot bring the note back.
			Match.tag('Removed', () =>
				notes.delete(note.id).pipe(
					Effect.andThen(
						retire({
							id: note.id,
							mergedInto: pipe(
								Match.value(update),
								Match.tag('remove', removal => removal.into),
								Match.orElse(() => Option.none<NoteId>())
							)
						})
					),
					Reactivity.mutation({...detailKeys(note.id), noteRetirements: []}),
					Effect.as(true)
				)
			),
			Match.tag('Changed', changed =>
				notes
					.update(Struct.pick(changed.note, Struct.keys(Note.update.fields)))
					.pipe(Effect.andThen(reindex(note.id)), Reactivity.mutation(detailKeys(note.id)), Effect.as(true))
			),
			Match.exhaustive
		)
	}

	function changeIn(id: NoteId, update: NoteChange) {
		return Effect.flatMap(
			findNote(id),
			Option.match({onNone: () => Effect.void, onSome: note => Effect.asVoid(storeChange(note, update))})
		)
	}

	// Called in the transaction that leaves the note organizing: once it commits, the person has asked again, the claim looks at once and the run links back to this request.
	function organizeLater(id: NoteId) {
		return Effect.flatMap(Effect.option(Effect.currentSpan), request =>
			sql.afterCommit(
				Effect.andThen(runs.requested(id, request), reactivity.invalidate({noteDetail: [id], stashProgress: []}))
			)
		)
	}

	// Only a new share asks a failed note again; resending the same capture pays for nothing.
	const share = Effect.fnUntraced(function* (
		saved: Note,
		capture: Capture,
		requester: UserId,
		location: Option.Option<CaptureLocation>
	) {
		if (saved.id === capture.id) return false
		const changed = yield* storeChange(saved, NoteChange.cases.share.make({capture, location}))
		if (saved.status === 'failed' || runs.isUnrecorded(saved.id)) {
			yield* changeIn(saved.id, NoteChange.cases.retry.make({requester}))
			yield* sql.afterCommit(Effect.asVoid(runs.cancel(saved.id)))
			yield* organizeLater(saved.id)
			return true
		}
		return changed
	})

	// The note read whole: its document, pictures, tags and their definitions land together, after which its old pictures go.
	const writeRead = Effect.fnUntraced(function* (
		id: NoteId,
		input: {
			author: Option.Option<string>
			document: string
			organization: Organization
			pictures: readonly ImageType[]
			readAt: DateTime.Utc
		}
	) {
		const note = Option.getOrUndefined(yield* findNote(id))
		// A read a stop ended between its last answer and its save leaves the stopped note as it is.
		if (note === undefined || note.status === 'failed') return false
		const found = reconcileOrganization(input.organization, Array.map(yield* listTagEntries(), Struct.get('name')))
		yield* deleteNoteTags(id)
		yield* Array.match(found.tags, {
			onEmpty: () => Effect.void,
			onNonEmpty: tags =>
				Effect.andThen(
					defineTags({createdAt: input.readAt, tags}),
					insertNoteTags(Array.map(tags, (entry, position) => ({noteId: id, position, tag: entry.name})))
				)
		})
		yield* deletePictures(id)
		yield* Array.match(input.pictures, {
			onEmpty: () => Effect.void,
			onNonEmpty: types => insertPictures(Array.map(types, (type, position) => ({noteId: id, position, type})))
		})
		yield* storeChange(
			note,
			NoteChange.cases.read.make({
				author: input.author,
				document: input.document,
				lessons: input.organization.lessons,
				readAt: input.readAt,
				summary: input.organization.summary,
				title: input.organization.title
			})
		)
		return true
	})

	return {
		// A change a run stores.
		change: (id: NoteId, update: NoteChange) =>
			pipe(changeIn(id, update), sql.withTransaction, runs.exclusive, asNotesError),
		changeIn,
		findNote,
		findResolved,
		findSaved,
		// A new note is searchable and waits for a claim from the transaction that saves it.
		insertNote: Effect.fnUntraced(function* (note: ReturnType<typeof newNote>) {
			return yield* Note.insert.makeEffect(note).pipe(
				Effect.flatMap(notes.insert),
				Effect.tap(() => reindex(note.id)),
				Effect.tap(() => organizeLater(note.id)),
				Reactivity.mutation(detailKeys(note.id))
			)
		}),
		listTagEntries,
		organizeLater,
		// A change that stores a provider's answer or settles the run; each try takes the permit on its own, so the pause before the next does not hold it.
		persist: Effect.fnUntraced(function* (id: NoteId, update: NoteChange) {
			return yield* pipe(
				changeIn(id, update),
				sql.withTransaction,
				// A share must see an unrecorded run as soon as its final write fails for good.
				Effect.tapError(error => {
					if (!NoteChange.isAnyOf(['stop'])(update) || busy(error)) return Effect.void
					return Effect.andThen(runs.unrecord(id), reactivity.invalidate({noteDetail: [id], stashProgress: []}))
				}),
				runs.exclusive,
				untilStored,
				asNotesError
			)
		}),
		pictureType: (key: {noteId: NoteId; position: number}) =>
			Effect.map(pictureType(key), Option.map(Struct.get('type'))),
		// The note read whole lands together or not at all, and watchers hear of it once it commits; a note removed meanwhile stays removed.
		read: (id: NoteId, input: Parameters<typeof writeRead>[1]) =>
			pipe(writeRead(id, input), sql.withTransaction, runs.exclusive, untilStored, asNotesError),
		retire,
		retired,
		share,
		storeChange
	}
})
