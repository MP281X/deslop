import {Array, Effect, Option, FileSystem, Path, Stream, String, pipe} from 'effect'

import {ChildProcess} from 'effect/process'

import type {BookingDocument} from '#flights/contract.ts'

// Browsers without PDF support can show the boarding pages using the host's
// Poppler tools. Never log ticket contents or persist the rendered copies.
// The original is always available, including for a long or locked document.
export const boardingPages = Effect.fn('Trips.boardingPages')(
	function* (ticket: BookingDocument) {
		if (ticket.mime !== 'application/pdf') return []
		const fs = yield* FileSystem.FileSystem
		const path = yield* Path.Path
		const directory = yield* fs.makeTempDirectoryScoped()
		if (
			(yield* Effect.flatMap(
				ChildProcess.make(
					'pdftoppm',
					['-jpeg', '-jpegopt', 'quality=92', '-scale-to', '1800', '-l', '8', '-', path.join(directory, 'page')],
					{forceKillAfter: '2 seconds', stderr: 'ignore', stdin: Stream.make(ticket.data), stdout: 'ignore'}
				),
				child => child.exitCode
			)) !== 0
		) {
			return []
		}

		return yield* pipe(
			yield* fs.readDirectory(directory),
			Array.sort(String.Order),
			Effect.forEach(file => fs.readFile(path.join(directory, file)), {concurrency: 1})
		)
	},
	Effect.scoped,
	Effect.timeout('12 seconds'),
	Effect.tapError(() => Effect.logWarning('PDF preview unavailable')),
	Effect.option,
	Effect.map(Option.getOrElse(() => []))
)
