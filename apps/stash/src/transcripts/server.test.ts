import {NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {Array, DateTime, Effect, Exit, FileSystem, Function, Layer, Option, Path, Record, Schema} from 'effect'

import {FetchHttpClient} from 'effect/http'
import {ChildProcessSpawner} from 'effect/process'

import {AiGateway} from '@deslop/runtime/server/ai'
import {UserId} from '@deslop/runtime/shared/auth'

import {Transcripts} from './server.ts'

import {MediaBudget, MediaError, MediaMetadata, Probe} from '#media/contract.ts'
import {Media} from '#media/server.ts'

const LINK = 'https://example.com/video'

// Whether a video without a sound track reads as silent, when its caption tracks answer with this file, no file, or a block.
const silent = Effect.fnUntraced(function* (video: {
	readonly blocked: boolean
	readonly captions: Option.Option<string>
	readonly seconds: Option.Option<number>
	readonly tracks: readonly string[]
}) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const directory = yield* fs.makeTempDirectoryScoped()
	const services = yield* Effect.context<ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Path.Path>()
	const media = yield* Schema.decodeEffect(MediaMetadata)({
		subtitles: Record.fromIterableWith(video.tracks, language => [language, [{}]]),
		title: 'Example',
		...Option.match(video.seconds, {onNone: () => ({}), onSome: duration => ({duration})})
	})
	const transcripts = yield* Effect.provide(Transcripts.make, [
		FetchHttpClient.layer,
		Layer.mock(AiGateway, {}),
		Layer.mock(Media, {
			fetch: Effect.fnUntraced(function* (_budget, _link, args: readonly string[]) {
				const captioning = Array.contains(args, '--skip-download')
				const work = path.dirname(Option.getOrElse(Array.last(args), Function.constant('')))
				if (!captioning) {
					yield* fs.writeFileString(path.join(work, 'audio.mp4'), '')
				} else if (Option.isSome(video.captions)) {
					yield* fs.writeFileString(path.join(work, 'captions.en.vtt'), video.captions.value)
				}
				return {
					exitCode: ChildProcessSpawner.ExitCode(video.blocked && captioning ? 1 : 0),
					stderr: video.blocked ? 'HTTP Error 429' : '',
					stdout: new Uint8Array()
				}
			}),
			inspect: () => Effect.succeed({media, url: LINK}),
			lengthOf: () => Effect.succeedNone,
			probe: () => Effect.succeed(Probe.make({format: Option.none(), streams: []})),
			withProcesses: effect =>
				effect.pipe(
					Effect.provideContext(services),
					Effect.mapError(cause =>
						Schema.is(MediaError)(cause) ? cause : MediaError.make({message: 'Unexpected', reason: Option.none()})
					)
				),
			workspace: () => fs.makeTempDirectoryScoped({directory})
		})
	])
	const budget = MediaBudget.make({deadline: DateTime.add(yield* DateTime.now, {hours: 1}), directory})
	const read = yield* Effect.exit(transcripts.read(budget, UserId.make('github:1'), LINK, Option.none()))
	return Exit.isSuccess(read) && Option.isNone(read.value.transcript)
}, Effect.scoped)

it.layer(NodeServices.layer)(test =>
	test.effect(
		'takes hearing nothing for silence only when every listed caption track could be read',
		Effect.fnUntraced(function* () {
			for (const seconds of [Option.some(60), Option.some(7201), Option.none()]) {
				const missing = {blocked: false, captions: Option.none(), seconds, tracks: ['en']}
				assert.isFalse(yield* silent(missing))
				assert.isFalse(yield* silent({...missing, blocked: true}))
				assert.isFalse(yield* silent({...missing, captions: Option.some('<html>Sign in to confirm</html>')}))
				assert.isTrue(yield* silent({...missing, captions: Option.some('WEBVTT\n\n00:00.000 --> 00:02.000\n \n')}))
				assert.isTrue(yield* silent({...missing, tracks: []}))
			}
		})
	)
)
