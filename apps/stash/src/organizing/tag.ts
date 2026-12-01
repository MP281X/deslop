import {Array, Boolean, Effect, FileSystem, Function, Option, Path, Result, String, pipe} from 'effect'

import type {UserId} from '@deslop/runtime/shared/auth'

import {Media} from '#media/server.ts'
import {commentOf, fitPictures, plainText} from '#notes/content.ts'
import {NoteChange, NotesError} from '#notes/contract.ts'
import type {NoteId, Picture, Note} from '#notes/contract.ts'
import {coverName} from '#notes/cover.ts'
import {Notes} from '#notes/server.ts'
import {asNotesError} from '#notes/writes.ts'
import {Organizer} from '#tags/server.ts'

export type Readable = Effect.Effect<void>

// Notes saved as organizing are read, tagged and settled by a few workers here; a request only saves the note and signals them.
export const noteTagger = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const media = yield* Media
	const notes = yield* Notes
	const organizer = yield* Organizer
	const photo = Effect.fnUntraced(function* (note: Note, label: string) {
		const failure = NotesError.make({
			message: 'The original photo is saved, but Stash could not prepare it for reading.',
			reason: 'UnreadablePhoto'
		})
		const bytes = yield* pipe(
			Effect.flatMap(media.budget, budget =>
				media.photo(budget, path.join(notes.directories.images, coverName(note.id, 'original')))
			),
			Effect.scoped,
			Effect.mapError(() => failure)
		)
		const images = fitPictures([{bytes, label, type: 'image/jpeg'}])
		if (Array.isReadonlyArrayEmpty(images)) return yield* failure
		return images
	})

	const tagNote = Effect.fnUntraced(function* (userId: UserId, note: Note, stills: Picture[], readable: Readable) {
		const label = Boolean.match(Option.isNone(note.file), {
			onFalse: Function.constant('The saved photo'),
			onTrue: Function.constant('Preview image')
		})
		const pictures = [
			...(yield* pipe(
				Option.toArray(note.coverRevision),
				Effect.forEach(
					Effect.fnUntraced(function* (revision) {
						return {...(yield* notes.image(note.id, revision)), label}
					}),
					{concurrency: 'unbounded'}
				),
				Effect.catch(error =>
					Effect.as(Effect.logWarning('The saved preview could not be read', error), Array.empty<Picture>())
				)
			)),
			...stills
		]
		const bounded = fitPictures(pictures)
		const hasText =
			String.isNonEmpty(plainText(note.content)) ||
			Option.exists(note.transcript, text => String.isNonEmpty(plainText(text))) ||
			String.isNonEmpty(commentOf(note.text))
		const pdf = Option.contains(note.file, 'application/pdf')
		const empty = !pdf && !hasText && Array.isReadonlyArrayEmpty(bounded)
		if (empty && !Option.contains(note.file, 'image/jpeg')) {
			return yield* notes.persist(note.id, NoteChange.cases.empty.make({}))
		}
		yield* Result.match(
			yield* Effect.result(
				Effect.gen(function* () {
					const images = yield* Boolean.match(empty, {
						onFalse: () => Effect.succeed(bounded),
						onTrue: () => photo(note, label)
					})
					const tags = yield* asNotesError(notes.tagEntries())
					const document = yield* Boolean.match(pdf, {
						onFalse: () => Effect.succeedNone,
						onTrue: () => Effect.asSome(asNotesError(fs.readFile(path.join(notes.directories.files, note.id))))
					})
					return yield* organizer.organize(userId, {document, images, note, tags})
				})
			),
			{
				// The organizer's message is already safe to show, and some, such as a missing key, say what to do.
				onFailure: error => notes.persist(note.id, NoteChange.cases.fail.make({issue: error.message})),
				onSuccess: Effect.fnUntraced(function* (organization) {
					yield* pipe(
						notes.organized(note.id, organization, note.text),
						Effect.withSpan('Notes.organized'),
						Effect.andThen(readable)
					)
				})
			}
		)
	})

	// Haiku calls may overlap; tag definitions and each note's organization still commit atomically.
	return (userId: UserId, id: NoteId, stills: Picture[], readable: Readable) =>
		pipe(
			notes.findNote(id),
			Effect.flatMap(
				Option.match({onNone: () => Effect.void, onSome: note => tagNote(userId, note, stills, readable)})
			),
			Effect.withSpan('Notes.tag', {attributes: {'note.id': id}})
		)
})
