import {
	Semaphore,
	Array,
	ByteSize,
	Context,
	Duration,
	Effect,
	FileSystem,
	Layer,
	Option,
	Path,
	Ref,
	Result,
	Schema,
	String,
	pipe
} from 'effect'

import type {HttpClient} from 'effect/http'

import {AiGateway} from '@deslop/runtime/server/ai'

import {MAX_TRANSCRIPTION_DURATION, audioReader} from './audio.ts'

import {CreatorCaptions, MediaError} from '#media/contract.ts'
import {captionTracks, captionTranscript, clock, isBlocked, mediaMarkdown} from '#media/media-text.ts'
import {Media} from '#media/server.ts'
import type {Inspected, Opened} from '#media/server.ts'
import {AUDIO_SKIPPED} from '#sources/document.ts'

export class Transcripts extends Context.Service<Transcripts>()('@deslop/stash/transcripts/server/Transcripts', {
	make: Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem
		const path = yield* Path.Path
		const tools = yield* Media
		const gateway = yield* AiGateway
		const http = yield* Effect.context<HttpClient.HttpClient>()
		const transcription = yield* Semaphore.make(1)
		const listen = audioReader({fs, gateway, http, path, tools, transcription})
		// A caption file is read whole, so one larger than any real track is refused.
		const readCaption = Effect.fnUntraced(function* (file: string) {
			if (ByteSize.isGreaterThan((yield* fs.stat(file)).size, ByteSize.mebibytes(16))) {
				return yield* MediaError.make({message: 'The caption file is too large to read.'})
			}
			return yield* fs.readFileString(file)
		})

		const trackTranscript = Effect.fnUntraced(function* (
			work: string,
			file: string,
			options: {readonly authored: boolean}
		) {
			if (!String.endsWith(file, '.json')) {
				// A file larger than any real track is refused before it is converted.
				const kept = yield* readCaption(path.join(work, file))
				const vtt = String.endsWith(file, '.vtt')
					? kept
					: new TextDecoder().decode(
							yield* tools.local('ffmpeg', 'convert the captions', [
								'-i',
								path.join(work, file),
								'-f',
								'webvtt',
								'pipe:1'
							])
						)
				const transcript = captionTranscript({authored: options.authored, vtt})
				// A site that blocks can answer a page of its own in the file's place.
				if (String.isEmpty(String.trim(transcript)) && !String.startsWith(vtt, 'WEBVTT')) {
					return yield* MediaError.make({message: 'yt-dlp downloaded no captions'})
				}
				return transcript
			}
			return pipe(
				(yield* Schema.decodeEffect(Schema.fromJsonString(CreatorCaptions))(yield* readCaption(path.join(work, file))))
					.utterances,
				Array.map(cue => {
					const text = String.trim(cue.text)
					if (String.isNonEmpty(text)) return `[${clock(cue.start_time)}] ${text}\n`
					return ''
				}),
				Array.join('')
			)
		})

		const fetchCaptions = Effect.fnUntraced(function* (opened: Opened, track: {authored: boolean; language: string}) {
			const work = yield* tools.workspace
			const result = yield* tools.fetch(
				opened.link,
				[
					'--skip-download',
					'--no-simulate',
					...(track.authored ? ['--write-subs', '--no-write-auto-subs'] : ['--write-auto-subs', '--no-write-subs']),
					'--sub-langs',
					`^${RegExp.escape(track.language)}$`,
					'--sub-format',
					'vtt/srt/best',
					'-o',
					path.join(work, 'captions')
				],
				{opened: Option.some(opened)}
			)
			if (result.exitCode !== 0) {
				if (isBlocked(result.stderr)) return {kind: 'blocked' as const}
				return yield* MediaError.make({message: `yt-dlp cannot download captions: ${result.stderr}`})
			}
			const files = yield* fs.readDirectory(work)
			if (Array.isReadonlyArrayEmpty(files)) {
				return yield* MediaError.make({message: 'yt-dlp downloaded no captions'})
			}
			for (const file of files) {
				const text = yield* trackTranscript(work, file, {authored: track.authored})
				if (String.isNonEmpty(String.trim(text))) return {kind: 'ready' as const, transcript: text}
			}
			return {kind: 'wordless' as const}
		})

		const downloadAudio = Effect.fnUntraced(function* (opened: Opened, video: string, work: string) {
			const args = [
				'-f',
				'bestaudio/best',
				// A direct video link, such as an X clip, reports no length until it is on disk.
				'--max-filesize',
				'500M',
				'-o',
				path.join(work, 'audio.%(ext)s')
			]
			// Download the direct video first; if it fails, try the inspected page once.
			const page = tools.fetch(opened.link, args, {opened: Option.some(opened)})
			const download = yield* video === opened.link
				? page
				: Effect.filterOrElse(
						tools.fetch(video, args),
						result => result.exitCode === 0,
						() => page
					)
			if (download.exitCode !== 0) {
				return yield* MediaError.make({message: `yt-dlp cannot download the audio: ${download.stderr}`})
			}
			return path.join(
				work,
				yield* pipe(
					yield* fs.readDirectory(work),
					Array.findFirst(
						file =>
							String.startsWith(file, 'audio.') && !String.endsWith(file, '.part') && !String.endsWith(file, '.ytdl')
					),
					Effect.fromOption(() => MediaError.make({message: 'yt-dlp downloaded no audio'}))
				)
			)
		})

		// Its listed caption tracks in turn: the first transcript, and whether a track was listed but could not be had.
		const readCaptions = Effect.fnUntraced(function* (found: Inspected) {
			const missed = yield* Ref.make(false)
			for (const track of captionTracks(found.media)) {
				// A broken authored track must not hide a working automatic or alternate-language track.
				const captioned = yield* fetchCaptions(found.opened, track).pipe(Effect.scoped, Effect.result)
				if (Result.isFailure(captioned)) {
					yield* Ref.set(missed, true)
					yield* Effect.logWarning('Caption track failed; trying another track or audio', captioned.failure)
				} else if (captioned.success.kind === 'ready') {
					return {missed: false, text: Option.some(captioned.success.transcript)}
				} else if (captioned.success.kind === 'blocked') {
					yield* Ref.set(missed, true)
					break
				}
			}
			return {missed: yield* Ref.get(missed), text: Option.none<string>()}
		})

		// What its audio says, or an explicit gap where it was not heard.
		const hear = Effect.fnUntraced(function* (found: Inspected, video: string) {
			if (Option.exists(found.media.duration, seconds => Duration.isGreaterThan(seconds, MAX_TRANSCRIPTION_DURATION))) {
				yield* Effect.logInfo('No captions, and the audio is too long to transcribe')
				return Option.some(AUDIO_SKIPPED)
			}

			const audio = yield* downloadAudio(found.opened, video, yield* tools.workspace)
			const seconds = yield* Option.match(found.media.duration, {
				onNone: () => tools.lengthOf(audio),
				onSome: Effect.succeedSome
			})
			if (
				Option.isNone(seconds) ||
				!Duration.between(seconds.value, {maximum: MAX_TRANSCRIPTION_DURATION, minimum: Duration.seconds(1)})
			) {
				yield* Effect.logInfo('No captions, and the audio is too short, too long or of unknown length to transcribe')
				return Option.some(AUDIO_SKIPPED)
			}
			return yield* listen({file: audio, seconds: seconds.value})
		})

		const transcribe = Effect.fnUntraced(function* <E, R>(
			found: Inspected,
			hearing: Effect.Effect<Option.Option<string>, E, R>
		) {
			const captions = yield* readCaptions(found)
			if (Option.isSome(captions.text)) return captions.text
			const heard = yield* hearing
			// A listed caption track proves someone speaks, so hearing nothing after one could not be had, also because the audio is too long, is not silence.
			if (captions.missed && (Option.isNone(heard) || Option.contains(heard, AUDIO_SKIPPED))) {
				return yield* MediaError.make({message: 'Captions exist but could not be downloaded, and no speech was heard.'})
			}
			return heard
		})

		return {
			// What a video says, from its page as it is opened.
			read: Effect.fn('Transcripts.read')(
				function* (link: string, video: string, inspected: Effect.Effect<Inspected, MediaError>) {
					const found = yield* inspected
					return {info: mediaMarkdown(found.media, link), transcript: yield* transcribe(found, hear(found, video))}
				},
				Effect.scoped,
				tools.withProcesses,
				Effect.timeoutOrElse({
					duration: '1 hour',
					orElse: () => Effect.fail(MediaError.make({message: 'Hearing the video ran past its hour.'}))
				})
			)
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
