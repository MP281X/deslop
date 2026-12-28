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
	Number,
	Path,
	Option,
	Random,
	Ref,
	Sink,
	Stream,
	Predicate,
	String,
	pipe
} from 'effect'

import {Dns} from 'effect/net'
import {ChildProcess, ChildProcessSpawner} from 'effect/process'
import {TestClock} from 'effect/testing'

import {Origins, originsOn} from '@deslop/runtime/server/origins'
import {ToolPath} from '@deslop/runtime/server/process'

import {MediaError} from './contract.ts'
import {Gate} from './gate.ts'
import {Media} from './server.ts'

const LINK = 'https://example.com/video'
const BLOCKED = 'ERROR: [TikTok] 123: Your IP address is blocked from accessing this post'
const PROXY = {STASH_PROXY: 'http://reader__sessid.{session}:secret@proxy.example:7777'}
const Status = Data.taggedEnum<ChildProcessSpawner.ExitStatus>()

const fixture = Effect.fnUntraced(function* (
	reply: (attempt: number) => Effect.Effect<string>,
	config: Record<string, string> = PROXY
) {
	const exits = yield* Ref.make(Array.empty<string>())
	const sources = yield* Ref.make(Array.empty<string>())
	const removed = yield* Ref.make(0)
	const media = yield* Effect.provide(Media.make('/stash'), [
		ConfigProvider.layer(ConfigProvider.fromUnknown(config)),
		Dns.layerStatic({hosts: {'example.com': ['93.184.215.14']}}),
		FileSystem.layerNoop({
			makeDirectory: () => Effect.void,
			makeTempDirectoryScoped: () =>
				Effect.acquireRelease(Effect.succeed('/stash/media/note-0/stills'), () =>
					Ref.update(removed, Number.increment)
				),
			readDirectory: () => Effect.succeed([]),
			remove: () => Effect.void,
			writeFile: () => Effect.void
		}),
		Path.layer,
		Layer.succeed(Origins, originsOn('example.test', 'stash')),
		// The way out itself, where the real gate names only a port of its own.
		Layer.succeed(Gate, exit => Effect.succeed(Option.getOrElse(exit, Function.constant('none')))),
		Layer.succeed(ToolPath, Effect.succeed),
		Layer.mock(ChildProcessSpawner.ChildProcessSpawner, {
			spawn: Effect.fnUntraced(function* (command: ChildProcess.Command) {
				if (!ChildProcess.isStandardCommand(command)) return yield* Effect.die('Unexpected pipeline')
				assert.strictEqual(command.command, 'yt-dlp')
				yield* Ref.update(
					sources,
					Array.appendAll(pipe(command.args, Array.filter(Predicate.isString), Array.takeRight(1)))
				)
				const way = yield* Stream.isStream(command.options.stdin)
					? command.options.stdin.pipe(Stream.decodeText, Stream.mkString)
					: Effect.succeed('')
				// What a tool inherits may hold a secret of the app, or a way round the gate.
				assert.deepStrictEqual(
					[command.options.env, command.options.extendEnv],
					[{HOME: '/stash/media', PATH: '/stash/media/no-programs'}, undefined]
				)
				const stderr = yield* reply(
					(yield* Ref.updateAndGet(exits, Array.append(String.replace(way, /^--proxy (?<way>.*)\n$/u, '$1')))).length
				)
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
		exits: Ref.get(exits),
		frames: media.frames(LINK, Option.none()),
		framesOf: (opened: Parameters<typeof media.frames>[1]) => media.frames(LINK, opened),
		inspect: Random.withSeed(media.inspect(LINK, Option.none()), 'sessions'),
		removed: Ref.get(removed),
		sources: Ref.get(sources)
	}
})

it.effect(
	'recovers from a TikTok IP block on a fresh proxy session',
	Effect.fnUntraced(function* () {
		const run = yield* fixture(attempt => Effect.succeed(attempt === 1 ? BLOCKED : ''))
		assert.strictEqual((yield* run.inspect).media.title, 'Recovered')
		const exits = yield* run.exits
		assert.lengthOf(exits, 2)
		for (const exit of exits) assert.match(exit, /reader__sessid\.\d+:secret@/u)
		assert.notStrictEqual(exits[0], exits[1])
	})
)

it.effect(
	'fetches a video’s file from the page opened already by the same address, and opens the page again only when that is refused',
	Effect.fnUntraced(function* () {
		const run = yield* fixture(attempt => Effect.succeed(attempt === 2 ? BLOCKED : ''))
		const page = yield* run.inspect
		yield* run.framesOf(Option.some(page.opened))
		assert.deepStrictEqual(yield* run.sources, [LINK, page.opened.file, LINK])
		const exits = yield* run.exits
		assert.strictEqual(exits[0], exits[1])
		assert.notStrictEqual(exits[1], exits[2])
	})
)

it.effect(
	'removes an opened page with the read that opened it',
	Effect.fnUntraced(function* () {
		const run = yield* fixture(() => Effect.succeed(''))
		yield* Effect.scoped(
			Effect.gen(function* () {
				yield* run.inspect
				assert.strictEqual(yield* run.removed, 0)
			})
		)
		assert.strictEqual(yield* run.removed, 1)
	})
)

it.effect(
	'stops after two retries and strips links from the last failure',
	Effect.fnUntraced(function* () {
		const run = yield* fixture(() => Effect.succeed(`${BLOCKED} https://video.example/clip?signature=1`))
		assert.deepStrictEqual(
			yield* Effect.flip(run.inspect),
			MediaError.make({message: `yt-dlp cannot read the video: ${BLOCKED} <link>`})
		)
		assert.lengthOf(yield* run.exits, 3)
	})
)

it.effect(
	'does not retry a private post or an IP block without a proxy',
	Effect.fnUntraced(function* () {
		const privatePost = yield* fixture(() => Effect.succeed('ERROR: [TikTok] 123: This post is private'))
		yield* Effect.flip(privatePost.inspect)
		assert.lengthOf(yield* privatePost.exits, 1)
		const direct = yield* fixture(() => Effect.succeed(BLOCKED), {})
		yield* Effect.flip(direct.inspect)
		assert.deepStrictEqual(yield* direct.exits, ['none'])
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
		assert.lengthOf(yield* run.exits, 2)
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
