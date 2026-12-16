import type {Context, FileSystem, Path, Semaphore} from 'effect'
import {
	Array,
	ByteSize,
	Duration,
	Effect,
	Function,
	Option,
	Predicate,
	Redacted,
	Result,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'

import {Base64} from 'effect/encoding'
import {HttpClient, HttpClientRequest, HttpClientResponse} from 'effect/http'

import type {AiGateway} from '@deslop/runtime/server/ai'
import type {UserId} from '@deslop/runtime/shared/auth'
import {fetchDecoded} from '@deslop/runtime/shared/fetch'
import {withOutcome} from '@deslop/runtime/shared/spans'

import {filterSpeech, recoverSpeech} from './speech.ts'
import type {TranscriptionProgress} from './speech.ts'

import {MediaError, Refusal, Transcript, TranscriptionResponse} from '#media/contract.ts'
import type {MediaBudget} from '#media/contract.ts'
import {captionTranscript, LOCAL_ONLY} from '#media/media-text.ts'
import type {Media} from '#media/server.ts'

export const MAX_TRANSCRIPTION_DURATION = Duration.hours(2)
export const NO_SPEECH = {complete: false, text: Option.none<string>()}

const transcriptOf = Effect.fnUntraced(function* (
	response: TranscriptionResponse,
	duration: Duration.Duration,
	index: number
) {
	const candidate = Option.flatMap(response.candidates, Array.head)
	const answer = yield* pipe(
		candidate,
		Option.filter(value => Option.contains(value.finishReason, 'STOP')),
		Option.flatMap(Struct.get('content')),
		Option.map(value =>
			pipe(
				value.parts,
				Array.filter(part => !Option.contains(part.thought, true)),
				Array.map(Struct.get('text')),
				Array.join('')
			)
		),
		Option.flatMap(Schema.decodeOption(Schema.fromJsonString(Transcript))),
		Option.match({
			onNone: () =>
				MediaError.make({
					message: `Audio chunk has no usable answer (${pipe(
						candidate,
						Option.flatMap(Struct.get('finishReason')),
						Option.getOrElse(Function.constant('missing or blocked'))
					)})`,
					reason: Option.none()
				}),
			onSome: Effect.succeed
		})
	)
	return yield* filterSpeech(answer, duration, index)
})

// What OpenCode Zen answered: a transcript, or Gateway's refusal, which ends the remaining chunks too, since they would only be refused.
const transcriptionAnswer = Effect.fnUntraced(function* (response: HttpClientResponse.HttpClientResponse) {
	if (response.status >= 200 && response.status < 300) {
		return yield* HttpClientResponse.schemaBodyJson(TranscriptionResponse)(response)
	}
	// Gateway's refusal carries its instruction, such as to save a key, which the person needs to see.
	if (Array.contains([401, 402, 403], response.status)) {
		const instruction = yield* response.text.pipe(
			Effect.flatMap(Schema.decodeEffect(Refusal)),
			Effect.map(refusal => refusal.error.message),
			Effect.result
		)
		return yield* MediaError.make({
			cause: Option.map(Result.getFailure(instruction), Redacted.make),
			message: Result.getOrElse(instruction, Function.constant('Gateway refused the transcription.')),
			reason: Option.some('Refused')
		})
	}
	return yield* MediaError.make({
		cause: Option.some(Redacted.make(response)),
		message: `OpenCode Zen answered with status ${response.status}.`,
		reason: response.status >= 500 ? Option.some('Unconfirmed') : Option.none()
	})
})

// What a video says: its creator's captions, else the audio the AI listens to, within a note's media budget.
export function audioReader(
	fs: FileSystem.FileSystem,
	path: Path.Path,
	tools: Media['Service'],
	gateway: AiGateway['Service'],
	http: Context.Context<HttpClient.HttpClient>,
	transcription: Semaphore.Semaphore
) {
	return Effect.fnUntraced(function* (
		budget: MediaBudget,
		userId: UserId,
		input: {file: string; progress?: TranscriptionProgress; seconds: Option.Option<Duration.Duration>}
	) {
		const media = yield* tools.probe(budget, input.file)
		for (const track of Array.filter(media.streams, stream => stream.codec_type === 'subtitle')) {
			const converted = yield* tools.run(
				budget,
				'ffmpeg',
				['-v', 'error', ...LOCAL_ONLY, '-i', input.file, '-map', `0:${track.index}`, '-f', 'webvtt', '-'],
				{output: ByteSize.mebibytes(16), stdin: Option.none()}
			)
			if (converted.exitCode === 0) {
				const transcript = captionTranscript({authored: true, vtt: new TextDecoder().decode(converted.stdout)})
				if (String.isNonEmpty(String.trim(transcript))) return {complete: true, text: Option.some(transcript)}
			}
		}
		if (!Array.some(media.streams, stream => stream.codec_type === 'audio')) return NO_SPEECH
		const limit = pipe(
			input.seconds,
			Option.orElse(() => Option.flatMap(media.format, Struct.get('duration'))),
			Option.filter(
				value =>
					Duration.isGreaterThanOrEqualTo(value, Duration.seconds(1)) &&
					Duration.isLessThanOrEqualTo(value, MAX_TRANSCRIPTION_DURATION)
			),
			Option.getOrUndefined
		)
		if (Predicate.isUndefined(limit)) return NO_SPEECH
		const speech = yield* Effect.mapError(
			Effect.all({authorize: gateway.authorize(userId), url: gateway.apiUrl}, {concurrency: 'unbounded'}),
			cause =>
				MediaError.make({
					cause: Option.some(Redacted.make(cause)),
					message: 'Transcription could not be authorized. Check the AI Gateway account.',
					reason: Option.none()
				})
		)
		const work = yield* tools.workspace(budget, 'deslop-speech-')
		// Two-minute s16 mono chunks stay below 4 MiB of FLAC and 5.34 MiB after base64, inside Gateway's 10 MiB body limit.
		const extracted = yield* tools.run(
			budget,
			'ffmpeg',
			[
				'-v',
				'error',
				...LOCAL_ONLY,
				'-i',
				input.file,
				// A TikTok audio track may be the whole song behind a short clip.
				'-t',
				`${Duration.toSeconds(Duration.sum(limit, Duration.seconds(1)))}`,
				'-vn',
				'-map_metadata',
				'-1',
				'-map',
				'0:a:0',
				'-ac',
				'1',
				'-ar',
				'16000',
				'-sample_fmt',
				's16',
				'-c:a',
				'flac',
				'-f',
				'segment',
				'-segment_time',
				'120',
				'-segment_list',
				path.join(work, 'chunks.csv'),
				'-segment_list_type',
				'csv',
				'-reset_timestamps',
				'1',
				path.join(work, 'part-%03d.flac')
			],
			{output: ByteSize.mebibytes(4), stdin: Option.none()}
		)
		if (extracted.exitCode !== 0) {
			return yield* MediaError.make({
				message: `ffmpeg cannot decode the audio: ${extracted.stderr}`,
				reason: Option.none()
			})
		}
		yield* transcription.takeScoped(1)

		// Raw FLAC segment headers may omit duration or retain the whole file's duration; the muxer's CSV has the actual boundaries.
		const chunks = yield* pipe(
			String.trim(yield* fs.readFileString(path.join(work, 'chunks.csv'))),
			String.split('\n'),
			Effect.forEach(
				line =>
					Schema.decodeUnknownEffect(Schema.Tuple([Schema.String, Schema.FiniteFromString, Schema.FiniteFromString]))(
						String.split(line, ',')
					),
				{concurrency: 1}
			)
		)
		return yield* recoverSpeech(
			chunks,
			Duration.toSeconds(limit),
			Effect.fnUntraced(function* (file, duration, index) {
				const audio = yield* Effect.mapError(fs.readFile(path.join(work, file)), cause =>
					MediaError.make({
						cause: Option.some(Redacted.make(cause)),
						message: 'The audio chunk could not be read.',
						reason: Option.none()
					})
				)
				return yield* pipe(
					HttpClientRequest.post(`${speech.url}/google/v1beta/models/gemini-3.5-flash-lite:generateContent`),
					HttpClientRequest.bodyJson({
						contents: [
							{
								parts: [
									{
										// Chunk-local times let recovered sentences keep their place in the original audio.
										text: 'Transcribe all spoken words verbatim in their original language as sentence segments with start times in seconds from the beginning of this audio chunk. Return kind "speech" and its segments. Do not summarize, translate or invent speech. Only for silence or music without speech, return kind "silence".'
									},
									{inlineData: {data: Base64.encode(audio), mimeType: 'audio/flac'}}
								],
								role: 'user'
							}
						],
						generationConfig: {
							maxOutputTokens: 4096,
							responseJsonSchema: Schema.toJsonSchemaDocument(Transcript).schema,
							responseMimeType: 'application/json'
						}
					}),
					Effect.flatMap(request => withOutcome(fetchDecoded(request, transcriptionAnswer, '1 minute'))),
					Effect.updateService(HttpClient.HttpClient, speech.authorize),
					Effect.provideContext(http),
					// OpenCode Zen is not a caller of ours: its request carries no trace context.
					Effect.provideService(HttpClient.TracerPropagationEnabled, false),
					Effect.mapError(cause => {
						if (Schema.is(MediaError)(cause)) return cause
						return MediaError.make({
							cause: Option.some(Redacted.make(cause)),
							message: 'OpenCode Zen transcription failed.',
							reason: Option.some('Unconfirmed')
						})
					}),
					Effect.flatMap(response => transcriptOf(response, duration, index)),
					Effect.withSpan('Media.transcribeAudio', {attributes: {kind: 'transcribe'}})
				)
			}),
			Option.fromUndefinedOr(input.progress)
		)
	}, Effect.scoped)
}
