import {ByteSize, Effect, Stream, Option} from 'effect'
import type {FileSystem} from 'effect'

import {NotesError} from './contract.ts'

// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- a sentence the server answers, not a figure a page draws
const tooLarge = NotesError.make({message: 'The photo is larger than 20 MB.', reason: Option.some('Invalid')})

// A shared photo, written beside its note's folder until the note that owns it commits.
export const stageUpload = Effect.fn('Upload.stageUpload')(function* (
	fs: FileSystem.FileSystem,
	partial: string,
	body: Stream.Stream<Uint8Array, unknown>
) {
	yield* body.pipe(
		Stream.mapError(cause => NotesError.make({cause: Option.some(cause), message: 'The upload broke off.'})),
		Stream.limitBytes(ByteSize.bytes(20_000_000), () => Stream.fail(tooLarge)),
		Stream.run(fs.sink(partial, {mode: 0o600})),
		Effect.catchTag('PlatformError', cause =>
			Effect.fail(NotesError.make({cause: Option.some(cause), message: 'The upload could not be written.'}))
		)
	)
})
