import {assert, it} from '@effect/vitest'

import {Effect, Function, Layer} from 'effect'

import {FetchHttpClient} from 'effect/http'

import {AiGateway, AiUnavailableError} from '@deslop/runtime/server/ai'

import {Organizer} from './server.ts'

const UNAVAILABLE = AiUnavailableError.make({message: 'AI processing is unavailable.'})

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
