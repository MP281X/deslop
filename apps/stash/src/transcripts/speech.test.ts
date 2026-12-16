import {assert, it} from '@effect/vitest'

import {Array, Context, Duration, Effect, Layer, Option, Result} from 'effect'

import {filterSpeech, recoverSpeech} from './speech.ts'

import {MediaError} from '#media/contract.ts'
import type {Transcript} from '#media/contract.ts'

const NORMAL = [
	['part-0.flac', 0, 120],
	['part-1.flac', 120, 240],
	['part-2.flac', 240, 290]
] as const
const GAPPED = [
	['part-0.flac', 0, 110],
	['part-1.flac', 120, 240],
	['part-2.flac', 240, 290]
] as const
const REFUSAL = MediaError.make({message: 'Save a key.', reason: Option.some('Refused')})

function speech(text: string) {
	return {kind: 'speech' as const, segments: [{start: Duration.seconds(2), text}]}
}

class Speech extends Context.Service<
	Speech,
	{
		read: (
			answers: readonly Result.Result<Transcript, MediaError>[],
			index: number
		) => Effect.Effect<Transcript, MediaError>
	}
>()('@deslop/stash/transcripts/speech.test/Speech') {
	static readonly layer = Layer.mock(this, {
		read: (answers, index) => Effect.fromResult(Option.getOrThrow(Array.get(answers, index)))
	})
}

const read = Effect.fnUntraced(function* (
	answers: readonly Result.Result<Transcript, MediaError>[],
	chunks: Parameters<typeof recoverSpeech>[0] = NORMAL
) {
	const service = yield* Speech
	return yield* Effect.result(
		recoverSpeech(chunks, 290, (_file, _duration, index) => service.read(answers, index), Option.none())
	)
})

it.layer(Speech.layer)(test => {
	test.effect('passes on an unconfirmed charge when no speech was recovered', () => {
		const lost = MediaError.make({message: 'Lost response', reason: Option.some('Unconfirmed')})
		return Effect.map(read([Result.fail(lost), Result.succeed({kind: 'silence'}), Result.fail(REFUSAL)]), answer =>
			assert.deepStrictEqual(answer, Result.fail(lost))
		)
	})

	test.effect('keeps speech recovered before a refusal without asking for later chunks', () =>
		Effect.map(read([Result.succeed(speech('Recovered words.')), Result.fail(REFUSAL)]), answer =>
			assert.deepStrictEqual(answer, Result.succeed({complete: false, text: Option.some('[00:02] Recovered words.\n')}))
		)
	)

	test.effect('returns the refusal rather than reporting silence when chunks are skipped', () =>
		Effect.map(read([Result.succeed({kind: 'silence'}), Result.fail(REFUSAL)]), answer =>
			assert.deepStrictEqual(answer, Result.fail(REFUSAL))
		)
	)

	test.effect('keeps earlier and later speech when a chunk cannot be read', () =>
		Effect.map(
			read([
				Result.succeed(speech('Recovered words.')),
				Result.fail(MediaError.make({message: 'The audio chunk could not be read.', reason: Option.none()})),
				Result.succeed(speech('Final words.'))
			]),
			answer =>
				assert.deepStrictEqual(
					answer,
					Result.succeed({complete: false, text: Option.some('[00:02] Recovered words.\n[04:02] Final words.\n')})
				)
		)
	)

	test.effect('keeps gaps in the audio timeline', () =>
		Effect.map(
			read([Result.succeed({kind: 'silence'}), Result.succeed(speech('After the gap.')), Result.fail(REFUSAL)], GAPPED),
			answer =>
				assert.deepStrictEqual(answer, Result.succeed({complete: false, text: Option.some('[02:02] After the gap.\n')}))
		)
	)

	test.effect('puts provider segments in spoken order', () =>
		Effect.map(
			read([
				Result.succeed({
					kind: 'speech',
					segments: [
						{start: Duration.seconds(50), text: 'Then return.'},
						{start: Duration.seconds(8), text: 'Go first.'}
					]
				}),
				Result.fail(REFUSAL)
			]),
			answer =>
				assert.deepStrictEqual(
					answer,
					Result.succeed({complete: false, text: Option.some('[00:08] Go first.\n[00:50] Then return.\n')})
				)
		)
	)
})

it.effect(
	'keeps the original fractional start of usable speech and drops repeated, noisy, and out-of-chunk segments',
	Effect.fnUntraced(function* () {
		const heard = {start: Duration.millis(1250), text: '明日行きます。'}
		const answer = yield* filterSpeech(
			{
				kind: 'speech',
				segments: [
					{start: Duration.seconds(30), text: 'From another chunk.'},
					{start: Duration.seconds(0), text: 'la la la la la'},
					heard,
					{...heard, start: Duration.seconds(4)},
					{start: Duration.seconds(6), text: '…'}
				]
			},
			Duration.seconds(30),
			0
		)
		assert.deepStrictEqual(answer, {kind: 'speech', segments: [heard]})
	})
)

it.effect('does not turn a chunk of unusable segments into confirmed silence', () =>
	Effect.map(Effect.flip(filterSpeech(speech('la la la la la'), Duration.seconds(30), 0)), error =>
		assert.instanceOf(error, MediaError)
	)
)
