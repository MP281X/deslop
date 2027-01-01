import {assert, it} from '@effect/vitest'

import {Effect, Function, Layer, pipe} from 'effect'

import {FetchHttpClient, HttpClient, HttpClientError} from 'effect/http'

import {AiGateway, AiUnavailableError} from '@deslop/runtime/server/ai'

import {Organizer, fitLine} from './server.ts'

import {failureOf} from '#notes/contract.ts'

const UNAVAILABLE = AiUnavailableError.make({message: 'AI processing is unavailable.'})

it('keeps whole words within the filing limits without splitting a long word’s last character', () => {
	assert.strictEqual(fitLine('Two words here', 9), 'Two words')
	assert.strictEqual(fitLine('Two words here', 8), 'Two')
	assert.strictEqual(fitLine('abcdefghij', 8), 'abcdefgh')
	assert.strictEqual(fitLine('abcdefg𐐀x', 8), 'abcdefg')
})

it.layer(
	Layer.provide(
		Organizer.layer,
		Layer.merge(
			Layer.succeed(AiGateway, AiGateway.of({apiUrl: Effect.fail(UNAVAILABLE), authorize: Function.identity})),
			FetchHttpClient.layer
		)
	)
)(test => {
	test.effect(
		'keeps the explanation when AI processing is unavailable',
		Effect.fnUntraced(function* () {
			assert.deepStrictEqual(
				yield* Effect.flatMap(Organizer, organizer =>
					organizer.organize({document: '# Saved words', pictures: [], tags: []})
				).pipe(
					Effect.flip,
					Effect.map(error => ({issue: error.message, tag: error._tag}))
				),
				{issue: 'AI processing is unavailable.', tag: 'NotesError'}
			)
		})
	)
})

it.layer(
	Layer.provide(
		Organizer.layer,
		Layer.merge(
			Layer.succeed(
				AiGateway,
				AiGateway.of({apiUrl: Effect.succeed('http://localhost'), authorize: Function.identity})
			),
			Layer.succeed(
				HttpClient.HttpClient,
				HttpClient.make(request =>
					Effect.fail(
						new HttpClientError.HttpClientError({
							reason: new HttpClientError.TransportError({cause: 'Cut off', request})
						})
					)
				)
			)
		)
	)
)(test => {
	test.effect(
		'leaves an answer lost on the way to be asked for again',
		Effect.fnUntraced(function* () {
			const lost = yield* pipe(
				Organizer,
				Effect.flatMap(organizer => organizer.organize({document: '# Saved words', pictures: [], tags: []})),
				Effect.flip
			)
			assert.strictEqual(failureOf(lost), 'Transient')
		})
	)
})
