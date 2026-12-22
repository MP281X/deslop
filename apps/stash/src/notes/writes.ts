import type {Cause, PlatformError, SchemaIssue} from 'effect'
import {
	Array,
	Clock,
	DateTime,
	Duration,
	Effect,
	Function,
	Match,
	Option,
	Predicate,
	Schedule,
	Schema,
	Struct,
	pipe
} from 'effect'

import {Reactivity} from 'effect/reactivity'
import type {SqlClient} from 'effect/sql'
import {SqlError, SqlModel, SqlSchema} from 'effect/sql'

import type {UserId} from '@deslop/runtime/shared/auth'

import type {newNote} from './changes.ts'
import {RetryPlan, changeNote, retryPlan} from './changes.ts'
import {
	NamedTag,
	Note,
	NoteChange,
	NoteId,
	NoteTag,
	NotesError,
	RetiredNote,
	Source,
	Tag,
	TagEntry
} from './contract.ts'
import type {Capture, CaptureLocation, Organization} from './contract.ts'
import {indexNotes} from './migrations.ts'
import type {Staged} from './pictures.ts'
import {pictureRows} from './pictures.ts'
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
	reactivity: Reactivity.Reactivity,
	preview: (note: Note, input: Option.Option<Staged>) => Effect.Effect<Note, PlatformError.PlatformError>
) {
	function reindex(id: NoteId) {
		return indexNotes(sql, sql`id = ${id}`)
	}

	// A note written without its search row, as one restored or seeded straight into the table, is found again from the start.
	yield* indexNotes(sql, sql`rowid NOT IN (SELECT rowid FROM note_search)`)

	const notes = yield* SqlModel.makeRepository(Note, {idColumn: 'id', spanPrefix: 'Notes', tableName: Note.table})

	// The note a capture resends or repeats: one post, link, text or photo is one note, whichever id brought it, even one deleted that Undo can still bring back.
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
				SELECT * FROM saved_notes AS notes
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
				FROM note_tags JOIN tags ON tags.name = note_tags.tag JOIN saved_notes ON saved_notes.id = note_tags.noteId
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

	// A deleted note that Undo can still bring back is not a saved one, so no reader, run or change finds it.
	const savedNote = SqlSchema.findOneOption({
		Request: NoteId,
		Result: Note,
		execute: id => sql`SELECT * FROM saved_notes WHERE id = ${id}`
	})
	function findNote(id: NoteId) {
		return asNotesError(savedNote(id))
	}
	const setDeleteAt = SqlSchema.void({
		Request: Schema.Struct({deleteAt: Schema.OptionFromNullOr(Schema.DateTimeUtcFromMillis), id: NoteId}),
		execute: row => sql`UPDATE notes SET deleteAt = ${row.deleteAt} WHERE id = ${row.id}`
	})
	// Hides a note or shows it again, on every open list; the posts that share its first slide change picture with it.
	const changeDeletion = Effect.fnUntraced(function* (note: Note, deleteAt: Option.Option<DateTime.Utc>) {
		const first = yield* pictures.picture({noteId: note.id, position: 0})
		yield* pictures.refreshPeers(note.id, Option.flatMap(first, Struct.get('fingerprint')))
		yield* Reactivity.mutation(setDeleteAt({deleteAt, id: note.id}), detailKeys(note.id))
	})

	// Only text and tag writes touch the full-text index. The retry clock belongs to this note and survives restarts.
	const updateNote = Effect.fnUntraced(function* (before: Note, note: typeof Note.update.Type, update: NoteChange) {
		if (NoteChange.isAnyOf(['read', 'share'])(update)) {
			yield* notes.update(note)
			if (Predicate.isTagged(update, 'read')) {
				yield* sql`UPDATE notes SET retries = 0, retryAt = NULL WHERE id = ${before.id} AND retries != 0`
			}
			if (Predicate.isTagged(update, 'read') || note.text !== before.text) yield* reindex(before.id)
			return
		}
		if (Predicate.isTagged(update, 'reread')) {
			yield* sql`UPDATE notes SET rereadIssue = ${update.issue}, retryAt = NULL WHERE id = ${before.id}`
			return
		}
		if (Predicate.isTagged(update, 'retry')) {
			yield* sql`UPDATE notes SET status = 'organizing', issue = NULL, failure = NULL, requester = ${update.requester},
				retries = 0, retryAt = NULL WHERE id = ${before.id}`
			return
		}
		const issue = yield* asNotesError(Effect.fromOption(note.issue))
		const failure = yield* asNotesError(Effect.fromOption(note.failure))
		const now = yield* Clock.currentTimeMillis
		const retryAt = RetryPlan.match(retryPlan(failure, before.retries), {
			Exhausted: () => sql`NULL`,
			Permanent: () => sql`NULL`,
			Scheduled: scheduled => sql`${now + Duration.toMillis(scheduled.delay)}`
		})
		yield* sql`UPDATE notes SET status = 'failed', issue = ${issue}, failure = ${failure}, retryAt = ${retryAt}
			WHERE id = ${before.id}`
	})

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
				pipe(
					updateNote(note, Struct.pick(changed.note, Struct.keys(Note.update.fields)), update),
					Reactivity.mutation(detailKeys(note.id)),
					Effect.as(true)
				)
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
			sql.afterCommit(Effect.andThen(runs.requested(id, request), reactivity.invalidate({noteDetail: [id]})))
		)
	}

	// Brings back a note waiting to be deleted: its tags may have moved meanwhile, and a read its deletion stopped starts again. Pages count a note past its time as gone, so one the sweep had not reached yet is stamped as just read, and they take its lessons again.
	const restore = Effect.fnUntraced(function* (note: Note) {
		if (Option.isSome(note.readAt) && Option.exists(note.deleteAt, DateTime.isLessThanOrEqualTo(yield* DateTime.now))) {
			yield* sql`UPDATE notes SET readAt = ${DateTime.toEpochMillis(yield* nextReadAt)} WHERE id = ${note.id}`
		}
		yield* changeDeletion(note, Option.none())
		yield* reindex(note.id)
		if (note.status === 'organizing') yield* organizeLater(note.id)
	})

	// Saved again, a deleted note is back in the same write, and one whose read failed is read again as a new save would be.
	const saveAgain = Effect.fnUntraced(function* (
		note: Note,
		requester: UserId,
		share: {readonly id: NoteId; readonly words: Option.Option<NoteChange>}
	) {
		yield* restore(note)
		yield* sql`UPDATE notes SET savedAgainAs = ${share.id} WHERE id = ${note.id}`
		if (Option.isSome(share.words)) yield* changeIn(note.id, share.words.value)
		if (note.status !== 'failed') return
		yield* changeIn(note.id, NoteChange.cases.retry.make({requester}))
		yield* organizeLater(note.id)
	})

	// An unchanged share must never restart work. Explicit Retry can still reopen a failed read.
	const share = Effect.fnUntraced(function* (
		saved: Note,
		capture: Capture,
		requester: UserId,
		location: Option.Option<CaptureLocation>
	) {
		if (saved.id === capture.id) return false
		const words = NoteChange.cases.share.make({capture, location})
		if (Option.isSome(saved.deleteAt)) {
			yield* saveAgain(saved, requester, {id: capture.id, words: Option.some(words)})
			return true
		}
		const changed = yield* storeChange(saved, words)
		if (changed && (saved.status === 'failed' || runs.isUnrecorded(saved.id) || saved.status === 'organizing')) {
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
			pictures: Option.Option<Staged>
			version: number
		}
	) {
		const note = Option.getOrUndefined(yield* findNote(id))
		// A read a stop ended between its last answer and its save leaves the stopped note as it is.
		if (Predicate.isUndefined(note) || note.status === 'failed' || !(yield* current(id, input.version))) {
			return Option.map(input.pictures, Struct.get('folder'))
		}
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
		yield* storeChange(
			yield* Effect.catch(preview(note, input.pictures), error =>
				Effect.as(Effect.logWarning('The fallback preview could not be kept', error), note)
			),
			NoteChange.cases.read.make({
				author: input.author,
				document: input.document,
				lessons: input.organization.lessons,
				readAt,
				summary: input.organization.summary,
				title: input.organization.title
			})
		)
		return previous
	})

	return {
		current,
		defer: Effect.fnUntraced(function* (id: NoteId, version: number) {
			const due = DateTime.toEpochMillis(DateTime.add(yield* DateTime.now, {hours: 1}))
			yield* asNotesError(sql`UPDATE notes SET retries = retries + 1, retryAt = ${due}
				WHERE id = ${id} AND (SELECT version FROM note_changes WHERE id = ${id}) = ${version}`)
			yield* reactivity.invalidate({noteDetail: [id]})
		}),
		findLatest,
		findNote,
		findSaved,
		// The note even while it waits to be deleted.
		findStored: (id: NoteId) => notes.findById(id).pipe(Effect.catchNoSuchElement, asNotesError),
		hide: (note: Note, deleteAt: DateTime.Utc) => changeDeletion(note, Option.some(deleteAt)),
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
		persist: Effect.fnUntraced(function* (id: NoteId, update: NoteChange, version: number) {
			return yield* Effect.when(changeIn(id, update), current(id, version)).pipe(
				Effect.asVoid,
				sql.withTransaction,
				// A share must see an unrecorded run as soon as its final write fails for good.
				Effect.tapError(error => {
					if (!NoteChange.isAnyOf(['stop'])(update) || busy(error)) return Effect.void
					return Effect.andThen(runs.unrecord(id), reactivity.invalidate({noteDetail: [id]}))
				}),
				runs.exclusive,
				untilStored,
				asNotesError
			)
		}),
		pictures,
		// The note read whole lands together or not at all, and watchers hear of it once it commits; a note removed meanwhile stays removed.
		read: (id: NoteId, input: Parameters<typeof writeRead>[1]) =>
			pipe(writeRead(id, input), sql.withTransaction, runs.exclusive, untilStored, asNotesError),
		restore,
		retire,
		retired,
		retry: Effect.fnUntraced(function* (id: NoteId, requester: UserId, version: Option.Option<number>) {
			const note = Option.getOrUndefined(yield* findNote(id))
			if (
				note?.status === 'ready' &&
				Option.isNone(note.document) &&
				Option.isSome(note.rereadIssue) &&
				Option.isNone(version)
			) {
				// Leave the note ready throughout. Only the successful read transaction may replace its words and tags.
				yield* Reactivity.mutation(
					sql`UPDATE notes SET requester = ${requester}, rereadIssue = NULL, retries = 0, retryAt = NULL WHERE id = ${id}`,
					detailKeys(id)
				)
				yield* sql.afterCommit(Effect.asVoid(runs.reread))
				return true
			}
			if (note?.status !== 'failed') return false
			if (Option.isNone(version)) {
				yield* storeChange(note, NoteChange.cases.retry.make({requester}))
			} else {
				if (!(yield* current(id, version.value))) return false
				yield* Reactivity.mutation(
					sql`UPDATE notes SET status = 'organizing', issue = NULL, failure = NULL, retries = retries + 1, retryAt = NULL
						WHERE id = ${id}`,
					detailKeys(id)
				)
			}
			yield* organizeLater(id)
			return true
		}),
		revision: Effect.fnUntraced(function* (id: NoteId) {
			return yield* revision(id).pipe(
				Effect.flatMap(Effect.fromOption),
				Effect.map(Struct.get('version')),
				asNotesError
			)
		}),
		saveAgain,
		share,
		storeChange
	}
})
