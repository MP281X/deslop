import {Effect, FileSystem, Option, Path, pipe} from 'effect'

import {NotesError} from './contract.ts'
import type {CoverRevision, Note, NoteId} from './contract.ts'

export function coverName(id: NoteId, revision: CoverRevision) {
	if (revision === 'original') return id
	return `${id}.${revision}`
}

export const coverFiles = Effect.fn('Cover.coverFiles')(function* (directory: string) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	function locate(id: NoteId, revision: CoverRevision) {
		return path.join(directory, coverName(id, revision))
	}
	return {
		read: Effect.fnUntraced(function* (note: Note, revision: CoverRevision) {
			return yield* pipe(
				note.image,
				Option.filter(() => Option.contains(note.coverRevision, revision)),
				Option.match({
					onNone: () =>
						Effect.fail(
							NotesError.make({
								cause: Option.none(),
								message: 'This note has no preview image at this revision.',
								reason: Option.none()
							})
						),
					onSome: type => Effect.map(fs.readFile(locate(note.id, revision)), bytes => ({bytes, type}))
				})
			)
		}),
		remove: (id: NoteId, revision: CoverRevision) => fs.remove(locate(id, revision), {force: true})
	}
})
