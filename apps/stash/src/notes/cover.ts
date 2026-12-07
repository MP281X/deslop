import {Effect, FileSystem, Option, Path, pipe} from 'effect'

import {Digest} from 'effect/crypto'

import {NotesError} from './contract.ts'
import type {CoverRevision, Image, Note, NoteId} from './contract.ts'

export function coverName(id: NoteId, revision: CoverRevision) {
	if (revision === 'original') return id
	return `${id}.${revision}`
}

export const coverFiles = Effect.fn('Cover.coverFiles')(function* (directory: string) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const digest = yield* Digest.Digest
	function locate(id: NoteId, revision: CoverRevision) {
		return path.join(directory, coverName(id, revision))
	}
	function remove(id: NoteId, revision: CoverRevision) {
		return fs.remove(locate(id, revision), {force: true})
	}
	function discard(id: NoteId, revision: CoverRevision) {
		return Effect.ignore(remove(id, revision), {log: 'Warn', message: 'A superseded cover stays on disk'})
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
		remove,
		store: Effect.fnUntraced(function* <E, R>(
			note: Note,
			image: Image,
			publish: (revision: CoverRevision) => Effect.Effect<void, E, R>
		) {
			const revision = yield* digest.digestHex(Digest.sha256, image.bytes)
			if (Option.contains(note.coverRevision, revision)) return
			const partial = path.join(yield* fs.makeTempDirectoryScoped({directory, prefix: 'cover-'}), 'image')
			yield* fs.writeFile(partial, image.bytes, {mode: 0o600})
			yield* fs.rename(partial, locate(note.id, revision)).pipe(
				Effect.andThen(Effect.onError(publish(revision), () => discard(note.id, revision))),
				Effect.andThen(
					pipe(
						note.coverRevision,
						Option.filter(previous => previous !== 'original' || !Option.contains(note.file, 'image/jpeg')),
						Option.match({onNone: () => Effect.void, onSome: previous => discard(note.id, previous)})
					)
				),
				Effect.uninterruptible
			)
		}, Effect.scoped)
	}
})
