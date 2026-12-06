import {assert, it} from '@effect/vitest'

import {Effect, Layer, pipe} from 'effect'

// oxlint-disable-next-line @deslop/coding-standards/test-boundaries -- The gateway stand-in fails before a provider client is built, so the fetch client only fills the layer's type.
import {FetchHttpClient} from 'effect/http'

import {AiGateway, AiUnavailableError} from '@deslop/runtime/server/ai'
import {UserId} from '@deslop/runtime/shared/auth'

import {Organizer} from './server.ts'

const USER = UserId.make('github:1')

it.effect(
	'keeps the gateway instruction when no gateway is configured',
	Effect.fnUntraced(function* () {
		const unavailable = AiUnavailableError.make({message: 'Start the app with --domain'})
		assert.deepStrictEqual(
			yield* pipe(
				Effect.flatMap(Organizer, organizer =>
					organizer.organize(USER, {document: '# Saved words', pictures: [], tags: []})
				),
				// oxlint-disable-next-line effecttsgo/strict-effect-provide -- A test-specific stand-in answers the gateway; the provider client is never built.
				Effect.provide(
					Layer.provide(
						Organizer.layer,
						Layer.merge(
							Layer.succeed(
								AiGateway,
								AiGateway.of({apiUrl: Effect.fail(unavailable), authorize: () => Effect.fail(unavailable)})
							),
							FetchHttpClient.layer
						)
					)
				),
				Effect.flip,
				Effect.map(error => ({issue: error.message, tag: error._tag}))
			),
			{issue: 'Start the app with --domain', tag: 'NotesError'}
		)
	})
)
