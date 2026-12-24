import {ByteSize, Effect, Option, Stream} from 'effect'

import {NotesError} from './contract.ts'

// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- a sentence the server answers, not a figure a page draws
const tooLarge = NotesError.make({message: 'The photo is larger than 20 MB.', reason: Option.some('Invalid')})

// A shared photo's bytes.
export const uploaded = Effect.fn('Upload.uploaded')((body: Stream.Stream<Uint8Array, unknown>) =>
	body.pipe(
		Stream.mapError(cause => NotesError.make({cause: Option.some(cause), message: 'The upload broke off.'})),
		Stream.limitBytes(ByteSize.bytes(20_000_000), () => Stream.fail(tooLarge)),
		Stream.mkUint8Array
	)
)
