import {assert, it} from '@effect/vitest'

import {Context, Effect, FileSystem, Function, Layer, Option, Path, Struct} from 'effect'

import {FetchHttpClient, HttpClient, HttpClientResponse, HttpServerResponse} from 'effect/http'
import {ChildProcessSpawner} from 'effect/process'

import {ToolPath} from '@deslop/runtime/server/process'

import {Proxies} from './server.ts'

import {Exposure} from '#exposures/contract.ts'
import {ExposureName} from '#inventory/contract.ts'

const probe = Effect.fnUntraced(function* (status: number, body: string, type: string) {
	return yield* Context.get(
		yield* Proxies.layer('/fixture').pipe(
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
					Layer.mock(ChildProcessSpawner.ChildProcessSpawner, {
						spawn: Function.constant(Effect.die('No child expected'))
					}),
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

it.effect(
	'a site counts as served only at the address and port Caddy’s own file holds',
	Effect.fnUntraced(function* () {
		const row = Exposure.make({
			hostname: 'web.example.com',
			name: ExposureName.make('web'),
			owner: 'user:web.service',
			port: 5173,
			state: 'active'
		})
		const proxies = Context.get(
			yield* Proxies.layer('/fixture').pipe(
				Layer.provide(
					Layer.mergeAll(
						FetchHttpClient.layer,
						Layer.mock(ChildProcessSpawner.ChildProcessSpawner, {}),
						Layer.succeed(
							FileSystem.FileSystem,
							FileSystem.makeNoop({
								exists: () => Effect.succeed(true),
								makeDirectory: () => Effect.void,
								readDirectory: () => Effect.succeed([]),
								readFileString: () =>
									Effect.succeed('{\n}\n\nweb.example.com {\n\tencode\n\treverse_proxy 127.0.0.1:5173\n}\n')
							})
						),
						Layer.succeed(ToolPath, () => Effect.die('No tool expected')),
						Path.layer
					)
				),
				Layer.build
			),
			Proxies
		)
		assert.deepStrictEqual(
			yield* proxies.served([
				row,
				Exposure.make(Struct.assign(row, {port: 5174})),
				Exposure.make(Struct.assign(row, {hostname: 'example.com'}))
			]),
			[row]
		)
	}, Effect.scoped)
)
