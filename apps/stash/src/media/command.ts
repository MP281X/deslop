import type {FileSystem, Path, PlatformError} from 'effect'
import {Array, ByteSize, Duration, Effect, Function, Match, Option, Stream, pipe} from 'effect'

import {ChildProcess} from 'effect/process'

import type {ToolPath} from '@deslop/runtime/server/process'

import {MediaError} from './contract.ts'
import type {MediaBudget} from './contract.ts'

const NOTE_BYTES = ByteSize.gibibytes(2)

function output(
	stream: Stream.Stream<Uint8Array, PlatformError.PlatformError>,
	command: string,
	limit: ByteSize.ByteSize
) {
	return Stream.limitBytes<PlatformError.PlatformError | MediaError, never>(stream, limit, () =>
		Stream.fail(
			MediaError.make({
				cause: Option.none(),
				message: `${command} wrote more than Stash reads.`,
				reason: Option.some('Budget')
			})
		)
	)
}

function outgrown() {
	return MediaError.make({
		cause: Option.none(),
		message: `The note's media work outgrew its ${ByteSize.format(NOTE_BYTES)}.`,
		reason: Option.some('Budget')
	})
}

// The tools a note's media work runs: yt-dlp and ffmpeg inside the note's own budget, its frames, and its link inspected.
export function mediaCommand(fs: FileSystem.FileSystem, path: Path.Path, locate: ToolPath['Service']) {
	// The bytes in the note's folder now; a file or folder a tool or another call removes while it is read counts as gone.
	const used = Effect.fnUntraced(function* (folder: string) {
		return Array.reduce(
			yield* Effect.forEach(
				yield* fs
					.readDirectory(folder, {recursive: true})
					.pipe(Effect.option, Effect.map(Option.getOrElse(Array.empty<string>))),
				name =>
					fs
						.stat(path.join(folder, name))
						.pipe(
							Effect.option,
							Effect.map(
								Option.match({
									onNone: () => ByteSize.bytes(0),
									onSome: found => (found.type === 'File' ? found.size : ByteSize.bytes(0))
								})
							)
						),
				{concurrency: 'unbounded'}
			),
			ByteSize.bytes(0),
			ByteSize.sum
		)
	})
	// The allowance is checked once a second while a tool runs and once more when it exits, not enforced as a quota: a tool can exceed it for up to a second, and what it leaves behind is found before its output is accepted.
	const overspent = Effect.fnUntraced(function* (folder: string) {
		while (!ByteSize.isGreaterThan(yield* used(folder), NOTE_BYTES)) yield* Effect.sleep('1 second')
		return yield* outgrown()
	})
	const withinAllowance = Effect.fnUntraced(function* (folder: string) {
		if (ByteSize.isGreaterThan(yield* used(folder), NOTE_BYTES)) return yield* outgrown()
	})
	return Effect.fn('Media.command')(function* (
		budget: MediaBudget,
		command: string,
		args: string[],
		options: {readonly output: ByteSize.ByteSize; readonly stdin: Option.Option<string>}
	) {
		yield* Effect.annotateCurrentSpan({command, 'command.arguments': args.length})
		yield* fs.makeDirectory(budget.directory, {mode: 0o700, recursive: true})
		const child = yield* ChildProcess.make(yield* locate(command), args, {
			forceKillAfter: Duration.seconds(5),
			stderr: 'pipe',
			stdin: Option.match(options.stdin, {
				onNone: Function.constant('ignore' as const),
				onSome: text => Stream.make(new TextEncoder().encode(text))
			}),
			stdout: 'pipe'
		})
		return yield* Effect.all(
			{
				exitCode: child.exitCode,
				stderr: output(child.stderr, command, ByteSize.mebibytes(1)).pipe(Stream.decodeText, Stream.mkString),
				stdout: Stream.mkUint8Array(output(child.stdout, command, options.output))
			},
			{concurrency: 'unbounded'}
		).pipe(
			Effect.raceFirst(overspent(budget.directory)),
			Effect.tap(() => withinAllowance(budget.directory)),
			Effect.timeoutOrElse({
				duration: pipe(
					Match.value(command),
					Match.when('yt-dlp', () => Duration.minutes(30)),
					Match.when('ffprobe', () => Duration.minutes(1)),
					Match.orElse(() => Duration.minutes(10))
				),
				orElse: () =>
					Effect.fail(
						MediaError.make({
							cause: Option.none(),
							message: `${command} exceeded its time limit`,
							reason: Option.some('Budget')
						})
					)
			})
		)
	}, Effect.scoped)
}
