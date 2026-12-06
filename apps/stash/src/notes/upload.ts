import {ByteSize, Effect, Stream, pipe} from 'effect'
import type {FileSystem} from 'effect'

import {NotesError} from './contract.ts'

const tooLarge = NotesError.make({message: 'The photo is larger than 20 MB.', reason: 'TooLarge'})

// A shared photo, written beside its note's folder until the note that owns it commits.
export const stageUpload = Effect.fnUntraced(function* (
	fs: FileSystem.FileSystem,
	partial: string,
	body: Stream.Stream<Uint8Array, unknown>
) {
	yield* pipe(
		body,
		Stream.mapError(cause => NotesError.make({cause, message: 'The upload broke off.'})),
		Stream.limitBytes(ByteSize.bytes(20_000_000), () => Stream.fail(tooLarge)),
		Stream.run(fs.sink(partial, {mode: 0o600})),
		Effect.catchTag('PlatformError', cause =>
			Effect.fail(NotesError.make({cause, message: 'The upload could not be written.'}))
		)
	)
})
