import {assert, it} from '@effect/vitest'

import {DateTime, Effect, Layer, Option, pipe} from 'effect'

// oxlint-disable-next-line @deslop/coding-standards/test-boundaries -- The gateway stand-in fails before a provider client is built, so the fetch client only fills the layer's type.
import {FetchHttpClient} from 'effect/http'

import {AiGateway, AiUnavailableError} from '@deslop/runtime/server/ai'
import {UserId} from '@deslop/runtime/shared/auth'

import {Organizer} from './server.ts'

import {newNote} from '#notes/changes.ts'
import {Note, NoteId} from '#notes/contract.ts'

const USER = UserId.make('github:1')

it.effect(
	'keeps the gateway instruction when no gateway is configured',
	Effect.fnUntraced(function* () {
		const unavailable = AiUnavailableError.make({message: 'Start the app with --domain'})
		assert.deepStrictEqual(
			yield* pipe(
				Effect.flatMap(Organizer, organizer =>
					organizer.organize(USER, {
						document: Option.none(),
						images: [],
						note: Note.make({
							...newNote(
								USER,
								{id: NoteId.make('6f1c9a52-8d0e-4c3b-9a51-2f6d7e8b9c02'), text: 'Saved words'},
								Option.none(),
								Option.none()
							),
							createdAt: DateTime.makeUnsafe(0)
						}),
						tags: []
					})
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
