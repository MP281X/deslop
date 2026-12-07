import {NodeChildProcessSpawner} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {Deferred, Effect, Fiber, FileSystem, Layer, Path, Option} from 'effect'

import {Dns} from 'effect/net'
import {TestClock} from 'effect/testing'

import {ToolPath} from '@deslop/runtime/server/process'

import {MediaError} from './contract.ts'
import {Media} from './server.ts'

it.effect(
	'stops a slow stills download without spending the note deadline',
	Effect.fnUntraced(function* () {
		const started = yield* Deferred.make<void>()
		const stopped = yield* Deferred.make<void>()
		const media = yield* Effect.provide(Media.make('/stash'), [
			Dns.layerStatic({hosts: {'example.com': ['93.184.215.14']}}),
			Layer.provideMerge(NodeChildProcessSpawner.layer, [
				FileSystem.layerNoop({
					makeDirectory: () => Effect.void,
					makeTempDirectoryScoped: () => Effect.succeed('/stash/media/note-0/stills'),
					remove: () => Effect.void
				}),
				Path.layer
			]),
			Layer.succeed(ToolPath, name => {
				// Stall the download before it starts a real process.
				if (name === 'yt-dlp') {
					return Deferred.succeed(started, undefined).pipe(
						Effect.andThen(Effect.never),
						Effect.onInterrupt(() => Deferred.succeed(stopped, undefined))
					)
				}
				return Effect.succeed(name)
			})
		])
		const download = yield* media
			.frames(yield* media.budget, 'https://example.com/video')
			.pipe(Effect.flip, Effect.forkChild)
		yield* Deferred.await(started)
		yield* TestClock.adjust('119 seconds')
		assert.isFalse(yield* Deferred.isDone(stopped))
		yield* TestClock.adjust('1 second')
		assert.isTrue(yield* Deferred.isDone(stopped))
		assert.deepStrictEqual(
			yield* Fiber.join(download),
			MediaError.make({
				cause: Option.none(),
				message: 'yt-dlp took too long to download the video for stills.',
				reason: Option.none()
			})
		)
	})
)
