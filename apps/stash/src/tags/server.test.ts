import {assert, it} from '@effect/vitest'

import {Effect, Layer, pipe} from 'effect'

import {FetchHttpClient} from 'effect/http'

import {AiGateway, AiUnavailableError} from '@deslop/runtime/server/ai'
import {UserId} from '@deslop/runtime/shared/auth'

import {Organizer} from './server.ts'

const USER = UserId.make('github:1')

const UNAVAILABLE = AiUnavailableError.make({message: 'Start the app with --domain'})

it.layer(
	Layer.provide(
		Organizer.layer,
		Layer.merge(
			Layer.succeed(
				AiGateway,
				AiGateway.of({apiUrl: Effect.fail(UNAVAILABLE), authorize: () => Effect.fail(UNAVAILABLE)})
			),
			FetchHttpClient.layer
		)
	)
)(test => {
	test.effect(
		'keeps the gateway instruction when no gateway is configured',
		Effect.fnUntraced(function* () {
			assert.deepStrictEqual(
				yield* pipe(
					Effect.flatMap(Organizer, organizer =>
						organizer.organize(USER, {document: '# Saved words', pictures: [], tags: []})
					),
					Effect.flip,
					Effect.map(error => ({issue: error.message, tag: error._tag}))
				),
				{issue: 'Start the app with --domain', tag: 'NotesError'}
			)
		})
	)
})
