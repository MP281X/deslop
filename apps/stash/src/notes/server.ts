import type {Cause, SchemaIssue} from 'effect'
import {
	Array,
	Boolean,
	ByteSize,
	Clock,
	Context,
	Duration,
	Effect,
	Fiber,
	FileSystem,
	Function,
	Layer,
	Match,
	Option,
	Path,
	RcMap,
	Schedule,
	Schema,
	Semaphore,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {Digest} from 'effect/crypto'
import type {PlatformError} from 'effect/PlatformError'
import {Reactivity} from 'effect/reactivity'
import {SqlClient, SqlError, SqlModel, SqlSchema} from 'effect/sql'

import {dataDirectory} from '@deslop/runtime/server/store'
import type {UserId} from '@deslop/runtime/shared/auth'

import {captureLocation, changeNote, newNote, savedLocation} from './changes.ts'
import {
	Note,
	NoteChange,
	NoteDestination,
	NoteId,
	NoteTag,
	NotesError,
	PdfBytes,
	RetiredNote,
	Tag,
	TagEntry,
	visibleStatus
} from './contract.ts'
import type {Capture, CaptureLocation, CoverRevision, FileType, Image, Organization} from './contract.ts'
import {coverFiles} from './cover.ts'
import {indexNotes, migrations} from './migrations.ts'
import {retirement} from './retirement.ts'
import {Runs} from './runs.ts'
import {captureUrl} from './shared.ts'

import {reconcileOrganization} from '#tags/tags.ts'

declare module 'effect/reactivity/Reactivity' {
	interface Keys {
		readonly notes: never
		readonly noteDetail: NoteId
		readonly noteRetirements: never
		readonly stashGallery: string
		readonly stashProgress: never
	}
}

export function asStorageNotesError(
	cause:
		| SqlError.SqlError
		| Schema.SchemaError
		| SchemaIssue.Issue
		| PlatformError
		| Cause.NoSuchElementError
		| NotesError
) {
	// A NotesError already says what happened, such as a deleted note's retired id.
	if (Schema.is(NotesError)(cause)) return cause
	return NotesError.make({cause, message: 'The notes or their files could not be read or written.'})
}

export const asNotesError = Effect.mapError(asStorageNotesError)

export const missing = NotesError.make({message: 'No note has this id; find its id with search_notes.'})

function detailKeys(id: NoteId) {
	return {noteDetail: [id], notes: []}
}

const longUpload = NotesError.make({message: 'The file is larger than 1 GiB.', reason: 'TooLarge'})
const longPdf = NotesError.make({message: 'The PDF is larger than 20 MB.', reason: 'TooLarge'})
const removed = NotesError.make({message: 'This note was deleted after it was saved.', reason: 'Removed'})

// SQLite waits its busy timeout for the write lock before it reports the database locked, so a retryable SQL error, wrapped or not, is a database still busy; any other storage failure is not helped by waiting.
function busy(error: unknown) {
	const cause = pipe(
		Match.value(error),
		Match.when(Schema.is(NotesError), failure => failure.cause),
		Match.orElse(Function.identity)
	)
	return SqlError.isSqlError(cause) && cause.isRetryable
}

const patiently = Schedule.modifyDelay(Schedule.exponential('1 second'), step =>
	Effect.succeed(Duration.min(step.duration, Duration.seconds(30)))
)

// What a provider answered, or the end of a run, is tried again with a growing pause until the database takes it: dropping it would ask the provider, and charge, again. A stop or a removal interrupts the wait.
function untilStored<A, E, R>(write: Effect.Effect<A, E, R>) {
	// oxlint-disable-next-line @deslop/coding-standards/retry-policy -- Only a busy database is retried, and the write is the one way an answer already paid for is kept; a bound would drop it and ask the provider again.
	return Effect.retry(write, {schedule: patiently, while: busy})
}

// The notes' rows and files, and what keeps them in step: the writes of a capture, an upload, a removal and each step of organizing, and the state that lets a run and a request take turns.
export class Notes extends Context.Service<Notes>()('@deslop/stash/notes/server/Notes', {
	make: Effect.fnUntraced(function* (directory: string) {
		const sql = yield* SqlClient.SqlClient
		const fs = yield* FileSystem.FileSystem
		const path = yield* Path.Path
		const images = path.join(directory, 'images')
		const files = path.join(directory, 'files')
		const covers = yield* coverFiles(images)
		function removeFiles(note: Note) {
			return pipe(
				Effect.forEach(
					Option.toArray(Option.filter(note.coverRevision, revision => revision !== 'original')),
					revision => covers.remove(note.id, revision),
					{concurrency: 1, discard: true}
				),
				Effect.andThen(covers.remove(note.id, 'original')),
				Effect.andThen(fs.remove(path.join(files, note.id), {force: true})),
				Effect.mapError(cause =>
					NotesError.make({cause, message: 'The note was deleted, but its saved files could not be removed.'})
				)
			)
		}
		const publications = yield* RcMap.make({lookup: (_id: NoteId) => Semaphore.make(1)})
		const runs = yield* Runs
		// Writes tell this Reactivity of their commits, so callers need none of their own.
		const reactivity = yield* Reactivity.Reactivity
		const withReactivity = Effect.provideService(Reactivity.Reactivity, reactivity)

		yield* asNotesError(fs.makeDirectory(images, {mode: 0o700, recursive: true}))
		yield* asNotesError(fs.makeDirectory(files, {mode: 0o700, recursive: true}))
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
				SELECT tags.name, tags.definition, count(*) AS count
				FROM note_tags JOIN tags ON tags.name = note_tags.tag
				GROUP BY tags.name
				ORDER BY count DESC, tags.name
			`
		})
		// A tag keeps the definition it was first given; one first used without a definition takes the next it is given.
		const defineTags = SqlSchema.void({
			Request: Schema.NonEmptyArray(Tag.insert),
			execute: rows => sql`
				INSERT INTO ${sql(Tag.table)} ${sql.insert(rows)}
				ON CONFLICT (name) DO UPDATE SET definition = coalesce(definition, excluded.definition)
			`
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
			return pipe(notes.findById(id), Effect.catchNoSuchElement, asNotesError)
		}

		function problem(id: NoteId) {
			return Option.liftPredicate('The result could not be saved.', () => runs.isUnrecorded(id))
		}

		// Store a transition against the note the caller reread inside its write transaction, so an intervening change survives and a note removed meanwhile stays removed.
		function storeChange(note: Note, update: NoteChange) {
			return pipe(
				Match.value(changeNote(note, update)),
				Match.tag('Unchanged', () => Effect.void),
				// The id stays retired, so a late resend of its capture cannot bring the note back.
				Match.tag('Removed', () =>
					pipe(
						notes.delete(note.id),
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
						Reactivity.mutation({...detailKeys(note.id), noteRetirements: []})
					)
				),
				Match.tag('Changed', changed =>
					pipe(
						notes.update(Struct.pick(changed.note, Struct.keys(Note.update.fields))),
						Effect.andThen(reindex(note.id)),
						Reactivity.mutation(detailKeys(note.id))
					)
				),
				Match.exhaustive
			)
		}

		function changeIn(id: NoteId, update: NoteChange) {
			return Effect.flatMap(
				findNote(id),
				Option.match({onNone: () => Effect.void, onSome: note => storeChange(note, update)})
			)
		}

		// A change a run stores.
		function change(id: NoteId, update: NoteChange) {
			return pipe(changeIn(id, update), sql.withTransaction, runs.exclusive, asNotesError)
		}

		// A change that stores a provider's answer or settles the run; each try takes the permit on its own, so the pause before the next does not hold it.
		function persist(id: NoteId, update: NoteChange) {
			return pipe(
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
			location?: CaptureLocation
		) {
			if (saved.id === capture.id) return
			yield* storeChange(saved, NoteChange.cases.share.make({capture, location}))
			if (saved.status === 'failed' || runs.isUnrecorded(saved.id)) {
				yield* changeIn(saved.id, NoteChange.cases.retry.make({requester}))
				yield* sql.afterCommit(Effect.asVoid(runs.cancel(saved.id)))
				yield* organizeLater(saved.id)
			}
		})

		// A new note is searchable and waits for a claim from the transaction that saves it.
		function insertNote(note: ReturnType<typeof newNote>) {
			return pipe(
				Note.insert.makeEffect(note),
				Effect.flatMap(notes.insert),
				Effect.tap(() => reindex(note.id)),
				Effect.tap(() => organizeLater(note.id)),
				Reactivity.mutation(detailKeys(note.id))
			)
		}

		const storeImage = Effect.fnUntraced(function* (id: NoteId, image: Image) {
			const permit = yield* RcMap.get(publications, id)
			yield* pipe(
				Effect.flatMap(
					findNote(id),
					Option.match({
						onNone: () => Effect.void,
						onSome: note =>
							covers.store(note, image, revision =>
								sql.withTransaction(changeIn(id, NoteChange.cases.image.make({image: image.type, revision})))
							)
					})
				),
				Semaphore.withPermit(permit),
				runs.exclusive,
				asNotesError
			)
		}, Effect.scoped)

		const writeOrganization = Effect.fnUntraced(function* (
			note: Note,
			found: ReturnType<typeof reconcileOrganization>,
			read: string
		) {
			yield* deleteNoteTags(note.id)
			yield* Array.match(found.tags, {
				onEmpty: () => Effect.void,
				onNonEmpty: tags =>
					Effect.andThen(
						defineTags(tags),
						insertNoteTags(Array.map(tags, (entry, position) => ({noteId: note.id, position, tag: entry.name})))
					)
			})
			yield* storeChange(note, NoteChange.cases.organize.make({organization: found.organization, read}))
		})

		// The organized note, its tags and their definitions land together or not at all, and watchers hear of it once it commits; a note removed meanwhile stays removed, and words shared after `read` stay visible.
		function organized(id: NoteId, organization: Organization, read: string) {
			return pipe(
				Effect.flatMap(
					findNote(id),
					Option.match({
						onNone: () => Effect.void,
						onSome: note =>
							Effect.flatMap(listTagEntries(), entries =>
								writeOrganization(
									note,
									reconcileOrganization(
										organization,
										Array.map(entries, entry => entry.name)
									),
									read
								)
							)
					})
				),
				sql.withTransaction,
				runs.exclusive,
				untilStored,
				asNotesError
			)
		}

		// Capture replay follows the same retired chain, without asking the provider again.
		function replay(id: NoteId) {
			return Effect.flatMap(
				retired.destination(id),
				NoteDestination.match({
					Joined: result => Effect.succeedSome(result.into),
					Missing: () => Effect.succeedNone,
					Removed: () => Effect.fail(removed)
				})
			)
		}

		const receive = Effect.fnUntraced(function* (
			userId: UserId,
			input: {body: Stream.Stream<Uint8Array, unknown>; id: NoteId; type: FileType}
		) {
			const limit = Boolean.match(input.type === 'application/pdf', {
				onFalse: () => ({bytes: ByteSize.gibibytes(1), error: longUpload}),
				onTrue: () => ({bytes: ByteSize.bytes(PdfBytes), error: longPdf})
			})
			const partial = path.join(yield* asNotesError(fs.makeTempDirectoryScoped({directory, prefix: 'upload-'})), 'body')
			yield* pipe(
				input.body,
				Stream.mapError(cause => NotesError.make({cause, message: 'The upload broke off.'})),
				Stream.limitBytes(limit.bytes, () => Stream.fail(limit.error)),
				Stream.run(fs.sink(partial, {mode: 0o600})),
				Effect.catchTag('PlatformError', cause =>
					Effect.fail(NotesError.make({cause, message: 'The upload could not be written.'}))
				)
			)
			const publication = yield* RcMap.get(publications, input.id)
			return yield* pipe(
				Effect.gen(function* () {
					// Removal holds the same permit, so an upload either lands before it or finds its id retired.
					if (Option.isSome(yield* retired.retired(input.id))) return yield* removed
					return yield* Option.match(yield* findNote(input.id), {
						onNone: Effect.fnUntraced(function* () {
							const stored = path.join(
								Boolean.match(input.type === 'image/jpeg', {onFalse: () => files, onTrue: () => images}),
								input.id
							)
							yield* asNotesError(fs.rename(partial, stored))
							yield* pipe(
								insertNote(newNote(userId, {id: input.id, text: ''}, Option.none(), Option.some(input.type))),
								asNotesError,
								Effect.onError(() =>
									Effect.ignore(fs.remove(stored, {force: true}), {
										log: 'Warn',
										message: 'An unaccepted upload stays on disk'
									})
								)
							)
						}),
						onSome: () => Effect.void
					})
				}),
				sql.withTransaction,
				Semaphore.withPermit(publication),
				asNotesError
			)
		})

		// The note, or the failure of an id no note has.
		function get(id: NoteId) {
			return Effect.flatMap(
				findNote(id),
				Option.match({
					onNone: () => Effect.fail(missing),
					onSome: note =>
						Effect.succeed(
							Note.make({...Struct.pick(note, Struct.keys(Note.fields)), status: visibleStatus(note.status)})
						)
				})
			)
		}

		return {
			capture: Effect.fn('Notes.capture')(function* (userId: UserId, input: Capture) {
				const receivedAt = yield* Clock.currentTimeMillis
				const text = String.trim(input.text)
				if (String.isEmpty(text)) {
					return yield* NotesError.make({message: 'Paste a link or write a note.', reason: 'Invalid'})
				}
				const capture = {id: input.id, text}
				const location = captureLocation(capture, receivedAt)
				const url = Option.fromUndefinedOr(captureUrl(text))
				// The note and the work of organizing it commit together, so a request that ends early still leaves it to a worker.
				const id = yield* pipe(
					replay(input.id),
					Effect.flatMap(
						Option.match({
							onNone: Effect.fnUntraced(function* () {
								return yield* Option.match(yield* findSaved({id: input.id, url}), {
									onNone: () => Effect.as(insertNote(newNote(userId, capture, url, Option.none(), location)), input.id),
									// Keep the joined id retired, so its resend after deletion is refused as deleted.
									onSome: Effect.fnUntraced(function* (found: Note) {
										yield* share(found, capture, userId, location)
										if (found.id !== input.id) {
											yield* Reactivity.mutation(retire({id: input.id, mergedInto: Option.some(found.id)}), {
												noteDetail: [input.id]
											})
										}
										return found.id
									})
								})
							}),
							onSome: Effect.succeed
						})
					),
					sql.withTransaction,
					runs.exclusive,
					asNotesError
				)
				return id
			}, withReactivity),
			captureFile: Effect.fn('Notes.captureFile')(function* (
				userId: UserId,
				input: {body: Stream.Stream<Uint8Array, unknown>; id: NoteId; type: FileType}
			) {
				// A resend of a kept upload answers with its note and a deleted one as deleted, without reading the body again.
				return yield* Option.match(yield* asNotesError(replay(input.id)), {
					onNone: Effect.fnUntraced(function* () {
						if (Option.isNone(yield* findNote(input.id))) yield* Effect.scoped(receive(userId, input))
						return input.id
					}),
					onSome: Effect.succeed
				})
			}, withReactivity),
			change,
			destination: retired.destination,
			directories: {files, images, root: directory},
			findNote,
			get,
			image: Effect.fn('Notes.image')(function* (id: NoteId, revision: CoverRevision) {
				return yield* asNotesError(Effect.flatMap(get(id), note => covers.read(note, revision)))
			}),
			organized,
			persist,
			problem,
			regenerate: Effect.fn('Notes.regenerate')(function* (userId: UserId, id: NoteId) {
				yield* get(id)
				// Signal cancellation only after commit; the old run keeps its slot until cleanup, without holding up other saves.
				const stopping = yield* runs.exclusive(
					Effect.uninterruptible(
						pipe(
							changeIn(id, NoteChange.cases.retry.make({requester: userId})),
							Effect.andThen(organizeLater(id)),
							sql.withTransaction,
							asNotesError,
							Effect.andThen(runs.cancel(id))
						)
					)
				)
				yield* Effect.forEach(Option.toArray(stopping), Fiber.await, {concurrency: 1, discard: true})
			}, withReactivity),
			remove: Effect.fn('Notes.remove')(
				function* (id: NoteId) {
					// No claim starts the note again between its deletion and the end of its run.
					yield* runs.exclusive(
						// An upload of this id publishes under the same permit, so its file lands before the removal or never.
						Semaphore.withPermit(
							yield* RcMap.get(publications, id),
							Effect.gen(function* () {
								// A deletion that fails leaves the run and the answer it waits to store alone; it holds the permit already, so it does not write as a run does.
								const note = yield* pipe(
									findNote(id),
									Effect.tap(
										Option.match({
											onNone: () => Effect.void,
											onSome: saved => storeChange(saved, NoteChange.cases.remove.make({into: Option.none()}))
										})
									),
									sql.withTransaction,
									asNotesError
								)
								yield* runs.forget(id)
								// The run ends before its files go, so it cannot write a preview after them; its stores find no note.
								yield* runs.stop(id)
								yield* Option.match(note, {onNone: () => Effect.void, onSome: removeFiles})
							})
						)
					)
				},
				Effect.scoped,
				withReactivity
			),
			// Once the link is resolved: the note takes its canonical link, or joins the note already saved under it, which leaves it with no files; none says it is gone.
			resolved: Effect.fnUntraced(function* (id: NoteId, url: string) {
				const result = yield* pipe(
					Effect.flatMap(
						findNote(id),
						Option.match({
							onNone: () => Effect.succeed({kept: Option.none<Note>(), retired: Option.none<Note>()}),
							onSome: Effect.fnUntraced(function* (current: Note) {
								return yield* Option.match(yield* findResolved({id, url}), {
									onNone: Effect.fnUntraced(function* () {
										yield* storeChange(current, NoteChange.cases.resolve.make({url}))
										return {kept: yield* findNote(id), retired: Option.none<Note>()}
									}),
									onSome: Effect.fnUntraced(function* (saved: Note) {
										yield* share(saved, {id, text: current.text}, current.requester, savedLocation(current))
										yield* storeChange(current, NoteChange.cases.remove.make({into: Option.some(saved.id)}))
										return {kept: Option.none<Note>(), retired: Option.some(current)}
									})
								})
							})
						})
					),
					sql.withTransaction,
					runs.exclusive,
					asNotesError
				)
				yield* Option.match(result.retired, {onNone: () => Effect.void, onSome: removeFiles})
				return result.kept
			}),
			storeImage,
			tagEntries: listTagEntries
		}
	})
}) {
	static readonly migrations = migrations
	static readonly layer = (directory: string) =>
		Layer.provide(Layer.effect(this, this.make(directory)), [this.migrations, Digest.layerWebCrypto])
}

export const layerNotes = Layer.unwrap(
	Effect.mapBoth(dataDirectory, {
		onFailure: cause => NotesError.make({cause, message: 'The notes folder could not be read.'}),
		onSuccess: Notes.layer
	})
)
