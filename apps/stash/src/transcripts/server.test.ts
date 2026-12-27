import {NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {Array, Effect, Exit, FileSystem, Function, Layer, Option, Path, Record, Schema} from 'effect'

import {FetchHttpClient} from 'effect/http'
import {ChildProcessSpawner} from 'effect/process'

import {AiGateway} from '@deslop/runtime/server/ai'

import {Transcripts} from './server.ts'

import {MediaError, MediaMetadata, Probe} from '#media/contract.ts'
import {Media} from '#media/server.ts'
import {AUDIO_SKIPPED} from '#sources/document.ts'

const LINK = 'https://example.com/video'

// Whether a video reads as silent when its caption tracks answer with this file, no file, or a block.
const heard = Effect.fnUntraced(function* (video: {
	readonly blocked: boolean
	readonly captions: Option.Option<string>
	readonly seconds: Option.Option<number>
	readonly sound: boolean
	readonly tracks: readonly string[]
}) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const services = yield* Effect.context<ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Path.Path>()
	const media = yield* Schema.decodeEffect(MediaMetadata)({
		subtitles: Record.fromIterableWith(video.tracks, language => [language, [{}]]),
		title: 'Example',
		...Option.match(video.seconds, {onNone: () => ({}), onSome: duration => ({duration})})
	})
	const read = yield* Effect.provide(Transcripts.make, [
		FetchHttpClient.layer,
		Layer.mock(AiGateway, {authorize: Function.identity}),
		Layer.mock(Media, {
			fetch: Effect.fnUntraced(function* (_link, args: readonly string[]) {
				const captioning = Array.contains(args, '--skip-download')
				const work = path.dirname(Option.getOrElse(Array.last(args), Function.constant('')))
				if (!captioning) {
					yield* fs.writeFileString(path.join(work, 'audio.mp4'), '')
				} else if (Option.isSome(video.captions)) {
					yield* fs.writeFileString(path.join(work, 'captions.en.vtt'), video.captions.value)
				}
				return {
					exitCode: ChildProcessSpawner.ExitCode(video.blocked && captioning ? 1 : 0),
					proxy: Option.none(),
					stderr: video.blocked ? 'HTTP Error 429' : '',
					stdout: new Uint8Array()
				}
			}),
			lengthOf: () => Effect.succeedNone,
			probe: () =>
				Effect.succeed(Probe.make({format: Option.none(), streams: video.sound ? [{codec_type: 'audio'}] : []})),
			withProcesses: effect =>
				effect.pipe(
					Effect.provideContext(services),
					Effect.mapError(cause => (Schema.is(MediaError)(cause) ? cause : MediaError.make({message: 'Unexpected'})))
				),
			workspace: fs.makeTempDirectoryScoped()
		})
	]).pipe(
		Effect.flatMap(transcripts =>
			transcripts.read(LINK, LINK, Effect.succeed({media, opened: {file: '', link: LINK, proxy: Option.none()}}))
		),
		Effect.exit
	)
	return Exit.isSuccess(read) ? Option.getOrUndefined(read.value.transcript) : 'failed'
}, Effect.scoped)

it.layer(NodeServices.layer)(test =>
	test.effect(
		'takes hearing nothing for silence only when every listed caption track could be read',
		Effect.fnUntraced(function* () {
			for (const seconds of [Option.some(60), Option.some(7201), Option.none()]) {
				const missing = {blocked: false, captions: Option.none(), seconds, sound: false, tracks: ['en']}
				assert.strictEqual(yield* heard(missing), 'failed')
				assert.strictEqual(yield* heard({...missing, blocked: true}), 'failed')
				assert.strictEqual(
					yield* heard({...missing, captions: Option.some('<html>Sign in to confirm</html>')}),
					'failed'
				)
				const expected = Option.contains(seconds, 60) ? undefined : AUDIO_SKIPPED
				assert.strictEqual(
					yield* heard({...missing, captions: Option.some('WEBVTT\n\n00:00.000 --> 00:02.000\n \n')}),
					expected
				)
				assert.strictEqual(yield* heard({...missing, tracks: []}), expected)
			}
		})
	)
)

it.layer(NodeServices.layer)(test =>
	test.effect(
		'never pays to hear a clip under a second',
		Effect.fnUntraced(function* () {
			const clip = {blocked: false, captions: Option.none(), sound: true, tracks: []}
			assert.strictEqual(yield* heard({...clip, seconds: Option.some(0)}), AUDIO_SKIPPED)
			assert.strictEqual(yield* heard({...clip, seconds: Option.some(0.5)}), AUDIO_SKIPPED)
			assert.strictEqual(yield* heard({...clip, seconds: Option.some(1)}), 'failed')
		})
	)
)
