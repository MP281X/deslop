import {Boolean, ByteSize, Effect, Option, Stream, pipe} from 'effect'
import type {FileSystem} from 'effect'

import {NotesError, PdfBytes, unsupportedUpload} from './contract.ts'
import type {FileType} from './contract.ts'

const longUpload = NotesError.make({message: 'The file is larger than 1 GiB.', reason: 'TooLarge'})
const longPdf = NotesError.make({message: 'The PDF is larger than 20 MB.', reason: 'TooLarge'})

export const stageUpload = Effect.fnUntraced(function* (
	fs: FileSystem.FileSystem,
	partial: string,
	type: FileType,
	body: Stream.Stream<Uint8Array, unknown>
) {
	const limit = Boolean.match(type === 'application/pdf', {
		onFalse: () => ({bytes: ByteSize.gibibytes(1), error: longUpload}),
		onTrue: () => ({bytes: ByteSize.bytes(PdfBytes), error: longPdf})
	})
	yield* pipe(
		body,
		Stream.mapError(cause => NotesError.make({cause, message: 'The upload broke off.'})),
		Stream.limitBytes(limit.bytes, () => Stream.fail(limit.error)),
		Stream.run(fs.sink(partial, {mode: 0o600})),
		Effect.catchTag('PlatformError', cause =>
			Effect.fail(NotesError.make({cause, message: 'The upload could not be written.'}))
		)
	)
	if (type === 'application/pdf') {
		yield* pipe(
			fs.open(partial),
			Effect.flatMap(file => file.readAlloc(5)),
			Effect.filterOrFail(
				Option.exists(bytes => new TextDecoder().decode(bytes) === '%PDF-'),
				() => unsupportedUpload
			),
			Effect.scoped
		)
	}
})
