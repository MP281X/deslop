import {Array, Duration, Effect, MutableList, Number, Option, Redacted, Result, String, Struct, pipe} from 'effect'

import {MediaError} from '#media/contract.ts'
import type {Transcript} from '#media/contract.ts'
import {clock} from '#media/media-text.ts'

export type TranscriptionProgress = (elapsed: number, total: number) => Effect.Effect<void>

// A failed, hallucinated, or out-of-range answer is not silence. Keep the start of each remaining segment as given.
export const filterSpeech = Effect.fn('Speech.filterSpeech')(function* (
	answer: Transcript,
	duration: Duration.Duration,
	index: number
) {
	if (answer.kind === 'silence') return answer
	const withinChunk = Array.filter(
		answer.segments,
		segment =>
			Duration.isGreaterThanOrEqualTo(segment.start, Duration.zero) && Duration.isLessThan(segment.start, duration)
	)
	if (withinChunk.length !== answer.segments.length) {
		yield* Effect.logWarning('Audio chunk returned timestamps outside its duration', {
			chunk: Number.increment(index),
			dropped: answer.segments.length - withinChunk.length
		})
	}
	const segments = pipe(
		withinChunk,
		Array.sortWith(Struct.get('start'), Duration.Order),
		Array.map(segment => ({...segment, text: String.trim(segment.text)})),
		Array.dedupeAdjacentWith((left, right) => left.text === right.text),
		Array.filter(segment => {
			const words = pipe(
				segment.text,
				String.toLowerCase,
				String.split(/[^\p{L}\p{N}']+/u),
				Array.filter(String.isNonEmpty)
			)
			return Array.isReadonlyArrayNonEmpty(words) && Array.dedupe(words).length * 3 > words.length
		})
	)
	if (Array.isReadonlyArrayEmpty(segments)) {
		return yield* MediaError.make({message: 'Audio chunk did not contain usable speech', reason: Option.none()})
	}
	return {kind: 'speech' as const, segments}
})

// Partial speech stays useful; a refusal stops the remaining requests but does not discard what was heard.
export const recoverSpeech = Effect.fn('Speech.recoverSpeech')(function* <R>(
	chunks: readonly (readonly [file: string, start: number, end: number])[],
	limit: number,
	read: (file: string, duration: Duration.Duration, index: number) => Effect.Effect<Transcript, MediaError, R>,
	progress: Option.Option<TranscriptionProgress>
) {
	const total = Option.match(Array.last(chunks), {onNone: () => limit, onSome: chunk => chunk[2]})
	if (Option.isSome(progress)) yield* progress.value(0, total)
	const heard = MutableList.make<{start: Duration.Duration; transcript: Result.Result<Transcript, MediaError>}>()
	yield* Effect.findFirst(
		chunks,
		Effect.fnUntraced(function* (chunk, index) {
			const transcript = yield* Effect.result(read(chunk[0], Duration.seconds(chunk[2] - chunk[1]), index))
			MutableList.append(heard, {start: Duration.seconds(chunk[1]), transcript})
			if (Result.isFailure(transcript)) {
				if (Option.contains(transcript.failure.reason, 'Refused')) return true
				yield* Effect.logWarning('Audio chunk failed; keeping the other chunks', {
					chunk: Number.increment(index),
					message: transcript.failure.message
				})
			}
			if (Option.isSome(progress)) yield* progress.value(chunk[2], total)
			return false
		})
	)
	const answers = MutableList.toArray(heard)
	const failures = pipe(
		answers,
		Array.map(Struct.get('transcript')),
		Array.filter(Result.isFailure),
		Array.map(Struct.get('failure'))
	)
	const text = pipe(
		answers,
		// The muxer's starts include any gaps between chunks.
		Array.flatMap(chunk =>
			Array.map(
				pipe(
					chunk.transcript,
					Result.getSuccess,
					Option.filter(answer => answer.kind === 'speech'),
					Option.map(Struct.get('segments')),
					Option.getOrElse(() => [])
				),
				segment => ({start: Duration.sum(chunk.start, segment.start), text: segment.text})
			)
		),
		Array.sortWith(Struct.get('start'), Duration.Order),
		Array.map(segment => `[${clock(segment.start)}] ${String.trim(segment.text)}\n`),
		Array.join('')
	)
	const refusal = Array.findFirst(failures, failure => Option.contains(failure.reason, 'Refused'))
	if (String.isNonEmpty(text)) {
		if (Option.isSome(refusal)) {
			yield* Effect.logWarning('Transcription was refused; keeping the speech already recovered')
		}
		return {complete: Array.isReadonlyArrayEmpty(failures), text: Option.some(text)}
	}
	if (Array.isReadonlyArrayEmpty(failures)) return {complete: true, text: Option.none<string>()}
	const unconfirmed = Array.findFirst(failures, failure => Option.contains(failure.reason, 'Unconfirmed'))
	if (Option.isSome(unconfirmed)) return yield* unconfirmed.value
	if (Option.isNone(refusal)) {
		return yield* MediaError.make({
			cause: Option.some(Redacted.make(failures)),
			message:
				failures.length === answers.length
					? 'Every audio chunk failed or was refused; no transcript was recovered.'
					: 'Audio chunks failed and no speech was recovered; silence could not be confirmed.',
			reason: Option.none()
		})
	}
	return yield* refusal.value
})
