import {assert, it} from '@effect/vitest'

import {
	Array,
	ConfigProvider,
	Data,
	Deferred,
	Effect,
	Fiber,
	FileSystem,
	Function,
	Layer,
	Path,
	Option,
	Random,
	Ref,
	Sink,
	Stream,
	String
} from 'effect'

import {Dns} from 'effect/net'
import {ChildProcess, ChildProcessSpawner} from 'effect/process'
import {TestClock} from 'effect/testing'

import {ToolPath} from '@deslop/runtime/server/process'

import {MediaError} from './contract.ts'
import {Media} from './server.ts'

const LINK = 'https://example.com/video'
const BLOCKED = 'ERROR: [TikTok] 123: Your IP address is blocked from accessing this post'
const PROXY = {STASH_PROXY: 'http://reader__sessid.{session}:secret@proxy.example:7777'}
const Status = Data.taggedEnum<ChildProcessSpawner.ExitStatus>()

const fixture = Effect.fnUntraced(function* (
	reply: (attempt: number) => Effect.Effect<string>,
	config: Record<string, string> = PROXY
) {
	const inputs = yield* Ref.make(Array.empty<string>())
	const media = yield* Effect.provide(Media.make('/stash'), [
		ConfigProvider.layer(ConfigProvider.fromUnknown(config)),
		Dns.layerStatic({hosts: {'example.com': ['93.184.215.14']}}),
		FileSystem.layerNoop({
			makeDirectory: () => Effect.void,
			makeTempDirectoryScoped: () => Effect.succeed('/stash/media/note-0/stills'),
			readDirectory: () => Effect.succeed([]),
			remove: () => Effect.void
		}),
		Path.layer,
		Layer.succeed(ToolPath, Effect.succeed),
		Layer.mock(ChildProcessSpawner.ChildProcessSpawner, {
			spawn: Effect.fnUntraced(function* (command: ChildProcess.Command) {
				if (!ChildProcess.isStandardCommand(command)) return yield* Effect.die('Unexpected pipeline')
				assert.strictEqual(command.command, 'yt-dlp')
				const input = yield* Stream.isStream(command.options.stdin)
					? command.options.stdin.pipe(Stream.decodeText, Stream.mkString)
					: Effect.succeed('')
				const stderr = yield* reply((yield* Ref.updateAndGet(inputs, Array.append(input))).length)
				const code = ChildProcessSpawner.ExitCode(String.isEmpty(stderr) ? 0 : 1)
				return ChildProcessSpawner.makeHandle({
					all: Stream.empty,
					exitCode: Effect.succeed(code),
					exitStatus: Effect.succeed(Status.Exited({code})),
					getInputFd: Function.constant(Sink.drain),
					getOutputFd: Function.constant(Stream.empty),
					isRunning: Effect.succeed(false),
					kill: () => Effect.void,
					pid: ChildProcessSpawner.ProcessId(42),
					stderr: Stream.encodeText(Stream.make(stderr)),
					stdin: Sink.drain,
					stdout: Stream.encodeText(Stream.make('{"title":"Recovered"}')),
					unref: Effect.succeed(Effect.void)
				})
			})
		})
	])
	return {
		frames: media.frames(LINK),
		inputs: Ref.get(inputs),
		inspect: Random.withSeed(media.inspect(LINK, Option.none()), 'sessions')
	}
})

it.effect(
	'recovers from a TikTok IP block on a fresh proxy session',
	Effect.fnUntraced(function* () {
		const run = yield* fixture(attempt => Effect.succeed(attempt === 1 ? BLOCKED : ''))
		assert.strictEqual((yield* run.inspect).media.title, 'Recovered')
		const inputs = yield* run.inputs
		assert.lengthOf(inputs, 2)
		for (const input of inputs) assert.match(input, /reader__sessid\.\d+:secret@/u)
		assert.notStrictEqual(inputs[0], inputs[1])
	})
)

it.effect(
	'stops after two retries and strips proxy credentials from the last failure',
	Effect.fnUntraced(function* () {
		const run = yield* fixture(() => Effect.succeed(`${BLOCKED} secret`))
		assert.deepStrictEqual(
			yield* Effect.flip(run.inspect),
			MediaError.make({message: `yt-dlp cannot read the video: ${BLOCKED} <proxy>`})
		)
		assert.lengthOf(yield* run.inputs, 3)
	})
)

it.effect(
	'does not retry a private post or an IP block without a proxy',
	Effect.fnUntraced(function* () {
		const privatePost = yield* fixture(() => Effect.succeed('ERROR: [TikTok] 123: This post is private'))
		yield* Effect.flip(privatePost.inspect)
		assert.lengthOf(yield* privatePost.inputs, 1)
		const direct = yield* fixture(() => Effect.succeed(BLOCKED), {})
		yield* Effect.flip(direct.inspect)
		assert.deepStrictEqual(yield* direct.inputs, [''])
	})
)

it.effect(
	'stops a slow stills retry within the original two minutes',
	Effect.fnUntraced(function* () {
		const stopped = yield* Deferred.make<void>()
		const run = yield* fixture(attempt => {
			if (attempt === 1) return Effect.delay(Effect.succeed(BLOCKED), '1 minute')
			return Effect.onInterrupt(Effect.never, () => Deferred.succeed(stopped, undefined))
		})
		const download = yield* run.frames.pipe(Effect.flip, Effect.forkChild)
		yield* TestClock.adjust('119 seconds')
		assert.lengthOf(yield* run.inputs, 2)
		assert.isFalse(yield* Deferred.isDone(stopped))
		yield* TestClock.adjust('1 second')
		assert.isTrue(yield* Deferred.isDone(stopped))
		assert.deepStrictEqual(
			yield* Fiber.join(download),
			MediaError.make({message: 'yt-dlp took too long to download the video for stills.'})
		)
	})
)

it.effect(
	'returns no stills when yt-dlp succeeds without writing a video file',
	Effect.fnUntraced(function* () {
		const run = yield* fixture(() => Effect.succeed(''))
		assert.deepStrictEqual(yield* run.frames, [])
	})
)
