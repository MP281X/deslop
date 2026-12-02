import {assert, it} from '@effect/vitest'

import {Context, Effect, FileSystem, Function, Layer, Option, Path, pipe} from 'effect'

// oxlint-disable-next-line @deslop/coding-standards/test-boundaries -- A local service stand-in exercises the evidence decision without a network request.
import {FetchHttpClient, HttpClient, HttpClientResponse, HttpServerResponse} from 'effect/http'
import {ChildProcessSpawner} from 'effect/process/ChildProcessSpawner'

import {ToolPath} from '@deslop/runtime/server/process'

import {Proxies} from './server.ts'

const probe = Effect.fnUntraced(function* (status: number, body: string, type: string) {
	return yield* Context.get(
		yield* pipe(
			Proxies.layer('/fixture'),
			Layer.provide(
				Layer.mergeAll(
					Layer.succeed(
						HttpClient.HttpClient,
						HttpClient.make(request =>
							Effect.gen(function* () {
								assert.strictEqual(request.url, 'http://127.0.0.1:5173/api/runtime')
								assert.strictEqual(
									Option.getOrThrow(yield* Effect.serviceOption(FetchHttpClient.RequestInit)).redirect,
									'manual'
								)
								return HttpClientResponse.fromWeb(
									request,
									HttpServerResponse.toWeb(
										HttpServerResponse.text(body, {
											contentType: type,
											headers: {location: 'https://other.invalid'},
											status
										})
									)
								)
							})
						)
					),
					Layer.mock(ChildProcessSpawner, {spawn: Function.constant(Effect.die('No child expected'))}),
					Layer.succeed(
						FileSystem.FileSystem,
						FileSystem.makeNoop({makeDirectory: () => Effect.void, readDirectory: () => Effect.succeed([])})
					),
					Layer.succeed(ToolPath, () => Effect.die('No tool expected')),
					Path.layer
				)
			),
			Layer.build
		),
		Proxies
	).runtime(5173)
}, Effect.scoped)

it.effect(
	'classifies a local plain HTTP answer without following redirects or trusting unreadable runtime JSON',
	Effect.fnUntraced(function* () {
		assert.isTrue(Option.isNone(yield* probe(200, '<main>plain</main>', 'text/html')))
		assert.isTrue(Option.isNone(yield* probe(404, '{}', 'application/json')))
		assert.isTrue(yield* Effect.isFailure(probe(302, '', 'text/html')))
		assert.isTrue(yield* Effect.isFailure(probe(200, '{', 'application/json')))
		assert.isTrue(yield* Effect.isFailure(probe(503, '{}', 'application/json')))
	})
)
