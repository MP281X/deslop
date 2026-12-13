import {assert, it} from '@effect/vitest'

import {Effect, Layer, Option} from 'effect'

import {FetchHttpClient} from 'effect/http'

import {AiGateway, AiUnavailableError} from '@deslop/runtime/server/ai'
import {UserId} from '@deslop/runtime/shared/auth'

import {Organizer} from './server.ts'

const USER = UserId.make('github:1')

const UNAVAILABLE = AiUnavailableError.make({cause: Option.none(), message: 'AI processing is unavailable.'})

it.layer(
	Layer.provide(
		Organizer.layer,
		Layer.merge(
			Layer.succeed(
				AiGateway,
				AiGateway.of({
					apiUrl: Effect.fail(UNAVAILABLE),
					authorize: Effect.fn('AiGateway.authorize')(() => Effect.fail(UNAVAILABLE))
				})
			),
			FetchHttpClient.layer
		)
	)
)(test => {
	test.effect(
		'keeps the explanation when AI processing is unavailable',
		Effect.fnUntraced(function* () {
			assert.deepStrictEqual(
				yield* Effect.flatMap(Organizer, organizer =>
					organizer.organize(USER, {document: '# Saved words', pictures: [], tags: []})
				).pipe(
					Effect.flip,
					Effect.map(error => ({issue: error.message, tag: error._tag}))
				),
				{issue: 'AI processing is unavailable.', tag: 'NotesError'}
			)
		})
	)
})
