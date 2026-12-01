import {assert, it} from '@effect/vitest'

import {ConfigProvider, Context, Effect, Layer, Ref, pipe} from 'effect'

// oxlint-disable-next-line @deslop/coding-standards/test-boundaries -- Only a canned identity answer is returned; the stand-in never sends a request.
import {Headers, HttpClient, HttpClientResponse, HttpServerResponse} from 'effect/http'
import {TestClock} from 'effect/testing'

import {Auth} from './auth.ts'

import {DEVELOPER, SESSION_COOKIE} from '#shared/auth.ts'

it.effect(
	'verification reuses its answer but two uses by the same browser both reach Auth',
	Effect.fnUntraced(function* () {
		const lookups = yield* Ref.make(0)
		const client = HttpClient.make(request =>
			pipe(
				lookups,
				Ref.update(count => count + 1),
				Effect.as(
					HttpClientResponse.fromWeb(
						request,
						HttpServerResponse.toWeb(HttpServerResponse.jsonUnsafe({...DEVELOPER, signOut: true}))
					)
				)
			)
		)
		const auth = Context.get(
			yield* Layer.build(
				Layer.provide(Auth.layer, [
					Layer.succeed(HttpClient.HttpClient, client),
					ConfigProvider.layer(ConfigProvider.fromUnknown({AUTH_URL: 'https://auth.example.test'}))
				])
			),
			Auth
		)
		const headers = Headers.fromInput({cookie: `${SESSION_COOKIE}=scratch`})
		yield* auth.account(headers)
		yield* auth.account(headers)
		assert.equal(yield* Ref.get(lookups), 1)
		yield* auth.user(headers)
		yield* TestClock.adjust('1 second')
		yield* auth.user(headers)
		assert.equal(yield* Ref.get(lookups), 3)
	})
)
