import type {Context, FileSystem, Path, Semaphore} from 'effect'
import {Array, Duration, Effect, Function, Option, Redacted, Result, Schema, String, Struct, pipe} from 'effect'

import {Base64} from 'effect/encoding'
import {HttpClient, HttpClientRequest, HttpClientResponse} from 'effect/http'

import {Refusal} from '@deslop/runtime/server/ai'
import type {AiGateway} from '@deslop/runtime/server/ai'
import {AccountRefusal} from '@deslop/runtime/shared/ai'
import {fetchDecoded} from '@deslop/runtime/shared/fetch'
import {withOutcome} from '@deslop/runtime/shared/spans'

import {filterSpeech, recoverSpeech} from './speech.ts'

import {MediaError, Transcript, TranscriptionResponse} from '#media/contract.ts'
import type {Media} from '#media/server.ts'

export const MAX_TRANSCRIPTION_DURATION = Duration.hours(2)
export const NO_SPEECH = Option.none<string>()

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
					)})`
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
	if (Schema.is(AccountRefusal)(response.status)) {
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
		message: `OpenCode Zen answered with status ${response.status}.`
	})
})

// What the AI hears in a video's audio.
export function audioReader(services: {
	fs: FileSystem.FileSystem
	gateway: AiGateway['Service']
	http: Context.Context<HttpClient.HttpClient>
	path: Path.Path
	tools: Media['Service']
	transcription: Semaphore.Semaphore
}) {
	return Effect.fnUntraced(function* (input: {file: string; seconds: Duration.Duration}) {
		if (!Array.some((yield* services.tools.probe(input.file)).streams, stream => stream.codec_type === 'audio')) {
			return NO_SPEECH
		}
		const apiUrl = yield* Effect.mapError(services.gateway.apiUrl, cause =>
			MediaError.make({
				cause: Option.some(Redacted.make(cause)),
				message: 'Transcription could not be authorized. Check the AI Gateway account.'
			})
		)
		const work = yield* services.tools.workspace
		// Two-minute s16 mono chunks stay below 4 MiB of FLAC and 5.34 MiB after base64, inside Gateway's 10 MiB body limit.
		yield* services.tools.local('ffmpeg', 'decode the audio', [
			'-i',
			input.file,
			// A TikTok audio track may be the whole song behind a short clip.
			'-t',
			`${Duration.toSeconds(Duration.sum(input.seconds, Duration.seconds(1)))}`,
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
			services.path.join(work, 'chunks.csv'),
			'-segment_list_type',
			'csv',
			'-reset_timestamps',
			'1',
			services.path.join(work, 'part-%03d.flac')
		])
		yield* services.transcription.takeScoped(1)

		// Raw FLAC segment headers may omit duration or retain the whole file's duration; the muxer's CSV has the actual boundaries.
		const chunks = yield* pipe(
			String.trim(yield* services.fs.readFileString(services.path.join(work, 'chunks.csv'))),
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
			Effect.fnUntraced(function* (file, duration, index) {
				const audio = yield* Effect.mapError(services.fs.readFile(services.path.join(work, file)), cause =>
					MediaError.make({cause: Option.some(Redacted.make(cause)), message: 'The audio chunk could not be read.'})
				)
				return yield* pipe(
					HttpClientRequest.post(`${apiUrl}/google/v1beta/models/gemini-3.5-flash-lite:generateContent`),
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
					Effect.updateService(HttpClient.HttpClient, services.gateway.authorize),
					Effect.provideContext(services.http),
					// OpenCode Zen is not a caller of ours: its request carries no trace context.
					Effect.provideService(HttpClient.TracerPropagationEnabled, false),
					Effect.mapError(cause => {
						if (Schema.is(MediaError)(cause)) return cause
						return MediaError.make({
							cause: Option.some(Redacted.make(cause)),
							message: 'OpenCode Zen transcription failed.'
						})
					}),
					Effect.flatMap(response => transcriptOf(response, duration, index)),
					Effect.withSpan('Media.transcribeAudio', {attributes: {kind: 'transcribe'}})
				)
			})
		)
	}, Effect.scoped)
}
