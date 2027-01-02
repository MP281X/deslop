import {createZstdDecompress} from 'node:zlib'

import {NodeStream} from '@effect/platform-node'

import {
	Array,
	ByteSize,
	Duration,
	Cache,
	Context,
	Effect,
	Exit,
	FileSystem,
	Function,
	Layer,
	Option,
	Path,
	Record,
	Schema,
	Stream,
	String,
	pipe
} from 'effect'
import type {PlatformError} from 'effect'

import {ChildProcess} from 'effect/process'

import {packageMetadata, packageRoot} from '#server/package.ts'
import {dataDirectory} from '#server/store.ts'

export class AppError extends Schema.TaggedError<AppError, {readonly brand: unique symbol}>()('AppError', {
	cause: Schema.OptionFromOptional(Schema.Defect()).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	message: Schema.String
}) {}

// A diagnostic quoted into a message keeps its start, where a failure is named, and its end, where a tool reports last; the middle goes, so a 4 MiB stderr never becomes a log line.
export function excerpt(text: string, limit = 2000) {
	if (text.length <= limit) return text
	return `${String.slice(text, 0, limit / 2)}\n… ${text.length - limit} characters left out …\n${String.slice(text, -limit / 2)}`
}

// The first word a command is given that is no flag, when it names what to do, as `show` in `systemctl --user show`: never a path, an address or a number. The words after it are only counted, as they can carry a token. A flag before it takes its value with `=`, or the value would read as the word.
export function verbOf(args: readonly string[]) {
	return pipe(
		args,
		Array.findFirst(word => !String.startsWith(word, '-')),
		Option.filter(word => Option.isSome(String.match(word, /^[a-z]+(?:-[a-z]+)*$/u)))
	)
}

// How a command ended by itself.
export type Ended = {readonly code: number; readonly stderr: string; readonly stdout: string}

// A command that never returns or floods its pipes is killed with its scope; a caller that expects a longer run names its own timeout. What is recorded names the program, not the folder it is in. Any exit but 0 is a failure, save one that `answer` reads as an answer, such as a container that is gone.
export const executeProcess = Effect.fn('Process.execute')(function* (
	command: string,
	args: string[],
	options: {readonly answer?: (ended: Ended) => Option.Option<string>; readonly timeout?: Duration.Input} = {}
) {
	const program = pipe(command, String.split('/'), Array.lastNonEmpty)
	yield* Effect.annotateCurrentSpan({
		command: program,
		'command.arguments': args.length,
		...Record.getSomes({'command.verb': verbOf(args)})
	})
	const process = yield* ChildProcess.make(command, args, {forceKillAfter: '5 seconds', stderr: 'pipe', stdout: 'pipe'})
	function text(stream: Stream.Stream<Uint8Array, PlatformError.PlatformError>, name: string) {
		return stream.pipe(
			Stream.limitBytes<PlatformError.PlatformError | AppError, never>(ByteSize.mebibytes(4), () =>
				Stream.fail(AppError.make({message: `${program} wrote more than 4 MiB of ${name}`}))
			),
			Stream.decodeText,
			Stream.mkString
		)
	}
	const timeout = options.timeout ?? '30 seconds'
	const result = yield* Effect.timeoutOrElse(
		Effect.all(
			{code: process.exitCode, stderr: text(process.stderr, 'stderr'), stdout: text(process.stdout, 'stdout')},
			{concurrency: 'unbounded'}
		),
		{
			duration: timeout,
			// Named by the command and its subcommand only: later arguments can carry paths, tokens or package specs.
			orElse: () =>
				AppError.make({
					message: `${program} ${args[0] ?? ''} did not finish within ${Duration.format(Duration.fromInputUnsafe(timeout))}`
				})
		}
	)
	if (result.code === 0) return result.stdout
	yield* Effect.annotateCurrentSpan('command.exit', result.code)
	return yield* Effect.fromOption((options.answer ?? Option.none)(result), () =>
		AppError.make({message: `${program} failed: ${excerpt(String.trim(result.stderr))}`})
	)
}, Effect.scoped)

// The app's native tools ship zstd-compressed in its `src/bin/`; the first use in a release unpacks one into the data directory. It replaces the earlier release's at the same path, so a service installed from there always finds one to start.
const tool = Effect.fnUntraced(function* (name: string) {
	yield* Effect.annotateCurrentSpan('tool', name)
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const version = (yield* packageMetadata).version
	const tools = path.join(yield* dataDirectory, 'tools')
	const target = path.join(tools, name)
	// Names the release the tool came from. It goes before the tool changes and returns after, so an unpacking that was cut short runs again.
	const unpacked = `${target}.version`
	if (Option.contains(yield* Effect.option(fs.readFileString(unpacked)), version) && (yield* fs.exists(target))) {
		return target
	}
	yield* fs.makeDirectory(tools, {recursive: true})
	yield* Effect.scoped(
		Effect.gen(function* () {
			const temporary = path.join(yield* fs.makeTempDirectoryScoped({directory: tools}), name)
			yield* pipe(
				fs.stream(path.join(packageRoot, 'src', 'bin', `${name}.zst`)),
				NodeStream.pipeThroughSimple(() => createZstdDecompress()),
				Stream.run(fs.sink(temporary))
			)
			yield* fs.chmod(temporary, 0o755)
			yield* fs.remove(unpacked, {force: true})
			yield* fs.rename(temporary, target)
		})
	)
	yield* fs.writeFileString(unpacked, version)
	return target
})

export class ToolPath extends Context.Service<ToolPath>()('@deslop/runtime/server/process/ToolPath', {
	make: Effect.gen(function* () {
		const paths = yield* Cache.makeWith(tool, {
			capacity: Infinity,
			requireServicesAt: 'lookup',
			timeToLive: Exit.match({onFailure: Function.constant(0), onSuccess: Function.constant('Infinity')})
		})
		return (name: string) => Cache.get(paths, name)
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
