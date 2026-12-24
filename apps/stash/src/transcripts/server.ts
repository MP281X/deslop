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
import type {UserId} from '@deslop/runtime/shared/auth'

import {MAX_TRANSCRIPTION_DURATION, NO_SPEECH, audioReader} from './audio.ts'

import {CreatorCaptions, MediaError} from '#media/contract.ts'
import type {MediaBudget, MediaMetadata} from '#media/contract.ts'
import {withinDeadline} from '#media/deadline.ts'
import {captionTracks, captionTranscript, clock, isBlocked, mediaMarkdown} from '#media/media-text.ts'
import {Media} from '#media/server.ts'

export class Transcripts extends Context.Service<Transcripts>()('@deslop/stash/transcripts/server/Transcripts', {
	make: Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem
		const path = yield* Path.Path
		const tools = yield* Media
		const listen = audioReader(
			fs,
			path,
			tools,
			yield* AiGateway,
			yield* Effect.context<HttpClient.HttpClient>(),
			yield* Semaphore.make(1)
		)
		// A caption file is read whole, so one larger than any real track is refused.
		const readCaption = Effect.fnUntraced(function* (file: string) {
			if (ByteSize.isGreaterThan((yield* fs.stat(file)).size, ByteSize.mebibytes(16))) {
				return yield* MediaError.make({message: 'The caption file is too large to read.', reason: Option.none()})
			}
			return yield* fs.readFileString(file)
		})

		const trackTranscript = Effect.fnUntraced(function* (
			work: string,
			file: string,
			options: {readonly authored: boolean}
		) {
			if (String.endsWith(file, '.vtt')) {
				const vtt = yield* readCaption(path.join(work, file))
				const transcript = captionTranscript({authored: options.authored, vtt})
				// A site that blocks can answer a page of its own in the file's place.
				if (String.isEmpty(String.trim(transcript)) && !String.startsWith(vtt, 'WEBVTT')) {
					return yield* MediaError.make({message: 'yt-dlp downloaded no captions', reason: Option.none()})
				}
				return transcript
			}
			if (!String.endsWith(file, '.json')) return ''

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

		const fetchCaptions = Effect.fnUntraced(function* (
			budget: MediaBudget,
			link: string,
			track: {authored: boolean; language: string}
		) {
			const work = yield* tools.workspace(budget, 'deslop-captions-')
			const result = yield* tools.fetch(budget, link, [
				'--skip-download',
				'--no-simulate',
				...(track.authored ? ['--write-subs', '--no-write-auto-subs'] : ['--write-auto-subs', '--no-write-subs']),
				'--sub-langs',
				`^${RegExp.escape(track.language)}$`,
				'--sub-format',
				'vtt/srt/best',
				'--convert-subs',
				'vtt',
				'-o',
				path.join(work, 'captions')
			])
			if (result.exitCode !== 0) {
				if (isBlocked(result.stderr)) return {kind: 'blocked' as const}
				return yield* MediaError.make({
					message: `yt-dlp cannot download captions: ${result.stderr}`,
					reason: Option.none()
				})
			}
			const files = yield* fs.readDirectory(work)
			if (Array.isReadonlyArrayEmpty(files)) {
				return yield* MediaError.make({message: 'yt-dlp downloaded no captions', reason: Option.none()})
			}
			for (const file of files) {
				const text = yield* trackTranscript(work, file, {authored: track.authored})
				if (String.isNonEmpty(String.trim(text))) return {kind: 'ready' as const, transcript: text}
			}
			return {kind: 'wordless' as const}
		})

		const downloadAudio = Effect.fnUntraced(function* (
			budget: MediaBudget,
			link: string,
			video: Option.Option<string>,
			work: string
		) {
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
			const download = yield* pipe(
				video,
				Option.filter(url => url !== link),
				Option.match({
					onNone: () => tools.fetch(budget, link, args),
					onSome: url =>
						Effect.filterOrElse(
							tools.fetch(budget, url, args),
							result => result.exitCode === 0,
							() => tools.fetch(budget, link, args)
						)
				})
			)
			if (download.exitCode !== 0) {
				return yield* MediaError.make({
					message: `yt-dlp cannot download the audio: ${download.stderr}`,
					reason: Option.none()
				})
			}
			return path.join(
				work,
				yield* pipe(
					Array.findFirst(
						yield* fs.readDirectory(work),
						file =>
							String.startsWith(file, 'audio.') && !String.endsWith(file, '.part') && !String.endsWith(file, '.ytdl')
					),
					Effect.fromOption,
					Effect.mapError(cause =>
						MediaError.make({cause: Option.some(cause), message: 'yt-dlp downloaded no audio', reason: Option.none()})
					)
				)
			)
		})

		// Its listed caption tracks in turn: the first transcript, and whether a track was listed but could not be had.
		const readCaptions = Effect.fnUntraced(function* (budget: MediaBudget, link: string, media: MediaMetadata) {
			const missed = yield* Ref.make(false)
			for (const track of captionTracks(media)) {
				// A broken authored track must not hide a working automatic or alternate-language track.
				const captioned = yield* fetchCaptions(budget, link, track).pipe(Effect.scoped, Effect.result)
				if (Result.isFailure(captioned)) {
					yield* Ref.set(missed, true)
					yield* Effect.logWarning('Caption track failed; trying another track or audio', captioned.failure)
				} else {
					if (captioned.success.kind === 'ready') {
						return {missed: false, text: Option.some(captioned.success.transcript)}
					}
					if (captioned.success.kind === 'blocked') {
						yield* Ref.set(missed, true)
						break
					}
				}
			}
			return {missed: yield* Ref.get(missed), text: Option.none<string>()}
		})

		// What its audio says, or nothing when it is too long to listen to.
		const hear = Effect.fnUntraced(function* (
			budget: MediaBudget,
			userId: UserId,
			link: string,
			media: MediaMetadata,
			video: Option.Option<string>
		) {
			if (Option.exists(media.duration, seconds => Duration.isGreaterThan(seconds, MAX_TRANSCRIPTION_DURATION))) {
				yield* Effect.logInfo('No captions, and the audio is too long to transcribe')
				return NO_SPEECH
			}

			const audio = yield* downloadAudio(budget, link, video, yield* tools.workspace(budget, 'deslop-media-'))
			const seconds = yield* Option.match(media.duration, {
				onNone: () => tools.lengthOf(budget, audio),
				onSome: Effect.succeedSome
			})
			if (!Option.exists(seconds, length => Duration.isLessThanOrEqualTo(length, MAX_TRANSCRIPTION_DURATION))) {
				yield* Effect.logInfo('No captions, and the audio is too long or of unknown length to transcribe')
				return NO_SPEECH
			}
			return yield* listen(budget, userId, {file: audio, seconds})
		})

		const transcribe = Effect.fnUntraced(function* <E, R>(
			budget: MediaBudget,
			found: {readonly media: MediaMetadata; readonly url: string},
			hearing: Effect.Effect<Option.Option<string>, E, R>
		) {
			const captions = yield* readCaptions(budget, found.url, found.media)
			if (Option.isSome(captions.text)) return captions.text
			const heard = yield* hearing
			// A listed caption track proves someone speaks, so hearing nothing after one could not be had, also because the audio is too long, is not silence.
			if (captions.missed && Option.isNone(heard)) {
				return yield* MediaError.make({
					message: 'Captions exist but could not be downloaded, and no speech was heard.',
					reason: Option.none()
				})
			}
			return heard
		})

		return {
			read: Effect.fn('Transcripts.read')(
				function* (budget: MediaBudget, userId: UserId, link: string, video: Option.Option<string>) {
					const found = yield* tools.inspect(budget, link, video)
					return {
						info: mediaMarkdown(found.media, link),
						transcript: yield* transcribe(budget, found, hear(budget, userId, found.url, found.media, video))
					}
				},
				Effect.scoped,
				tools.withProcesses,
				(effect, budget) => withinDeadline(budget)(effect)
			)
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
