import {Array, Effect, FileSystem, Path, Stream, String, pipe} from 'effect'

import {ChildProcess, ChildProcessSpawner} from 'effect/process'

import {TicketPage} from '#rides/contract.ts'
import type {BookingDocument} from '#rides/contract.ts'

// A photo at the same pixels and in its own colours, in a third of its bytes; nothing for one that is larger than a phone's, or that would not shrink.
const photoPage = Effect.fnUntraced(function* (ticket: BookingDocument) {
	const child = yield* ChildProcess.make(
		'magick',
		[
			'-limit',
			'width',
			'8KP',
			'-limit',
			'height',
			'8KP',
			'-limit',
			'memory',
			'512MiB',
			'-limit',
			'map',
			'0',
			'-limit',
			'disk',
			'0',
			'jpeg:-',
			'-auto-orient',
			'+profile',
			'!icc,*',
			'-quality',
			'90',
			'-define',
			'webp:method=2',
			'webp:-'
		],
		{forceKillAfter: '2 seconds', stderr: 'ignore', stdin: Stream.make(ticket.data)}
	)
	const image = yield* Stream.mkUint8Array(child.stdout)
	if ((yield* child.exitCode) !== 0) return yield* Effect.fail('Unreadable photo')
	return image.length < ticket.data.length ? [TicketPage.make({image, photo: true, text: ''})] : []
})

// Browsers without PDF support can show the boarding pages using the host's
// Poppler tools. Never log ticket contents or persist the rendered copies.
// The original is always available, including for a long or locked document.
export const boardingPages = Effect.fn('Trips.boardingPages')(
	function* (ticket: BookingDocument) {
		if (ticket.mime === 'image/jpeg') return yield* photoPage(ticket)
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

		// What each page prints tells whose code it holds and for which train; without it the pages still show.
		const printed = yield* pipe(
			ChildProcessSpawner.ChildProcessSpawner,
			Effect.flatMap(spawner =>
				spawner.string(
					ChildProcess.make('pdftotext', ['-l', '8', '-layout', '-', '-'], {
						forceKillAfter: '2 seconds',
						stderr: 'ignore',
						stdin: Stream.make(ticket.data)
					})
				)
			),
			Effect.map(String.split('\f')),
			Effect.tapError(() => Effect.logWarning('Ticket text unavailable')),
			Effect.orElseSucceed(Array.empty<string>)
		)
		return yield* pipe(
			yield* fs.readDirectory(directory),
			Array.sort(String.Order),
			Effect.forEach(
				(file, index) =>
					Effect.map(fs.readFile(path.join(directory, file)), image =>
						TicketPage.make({image, photo: false, text: printed[index] ?? ''})
					),
				{concurrency: 1}
			)
		)
	},
	Effect.scoped,
	Effect.timeout('12 seconds'),
	Effect.tapError(() => Effect.logWarning('Ticket preview unavailable')),
	Effect.orElseSucceed(Array.empty<TicketPage>)
)
