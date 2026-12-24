import {assert, it} from '@effect/vitest'

import {
	Array,
	Context,
	Effect,
	Exit,
	FileSystem,
	Function,
	Layer,
	MutableList,
	Option,
	Path,
	Predicate,
	Struct,
	Tracer,
	Tuple
} from 'effect'

import {FetchHttpClient, HttpClient, HttpClientResponse, HttpServerResponse} from 'effect/http'
import {ChildProcessSpawner} from 'effect/process'

import {ToolPath} from '@deslop/runtime/server/process'
import {layerAnswers} from '@deslop/runtime/shared/spans'

import {Proxies} from './server.ts'

import {Exposure} from '#exposures/contract.ts'
import {ExposureName} from '#inventory/contract.ts'

// What Caddy 2 answers for one site, `encode` step included.
const LOADED = {
	admin: {listen: '127.0.0.1:20219'},
	apps: {
		http: {
			servers: {
				srv0: {
					listen: [':443'],
					routes: [
						{
							handle: [
								{
									handler: 'subroute',
									routes: [
										{
											handle: [
												{encodings: {gzip: {}, zstd: {}}, handler: 'encode', prefer: ['zstd', 'gzip']},
												{handler: 'reverse_proxy', upstreams: [{dial: '127.0.0.1:5173'}]}
											]
										}
									]
								}
							],
							match: [{host: ['web.example.com']}],
							terminal: true
						}
					]
				}
			}
		}
	}
}

// The proxies over a machine whose HTTP requests `answer` answers and whose Caddyfile is `file`, with no program and no tool to run.
function answering(answer: (url: string) => Effect.Effect<HttpServerResponse.HttpServerResponse>, file = '') {
	return Effect.map(
		Proxies.layer('/fixture').pipe(
			Layer.provide(
				Layer.mergeAll(
					Layer.succeed(
						HttpClient.HttpClient,
						HttpClient.make(request =>
							Effect.map(answer(request.url), response =>
								HttpClientResponse.fromWeb(request, HttpServerResponse.toWeb(response))
							)
						)
					),
					Layer.mock(ChildProcessSpawner.ChildProcessSpawner, {
						spawn: Function.constant(Effect.die('No child expected'))
					}),
					Layer.succeed(
						FileSystem.FileSystem,
						FileSystem.makeNoop({
							makeDirectory: () => Effect.void,
							readDirectory: () => Effect.succeed([]),
							readFileString: () => Effect.succeed(file)
						})
					),
					Layer.succeed(ToolPath, () => Effect.die('No tool expected')),
					Path.layer
				)
			),
			Layer.build
		),
		Context.get(Proxies)
	)
}

const probe = Effect.fnUntraced(function* (status: number, body: string, type: string) {
	return yield* (yield* answering(
		Effect.fnUntraced(function* (url) {
			assert.strictEqual(url, 'http://127.0.0.1:5173/api/runtime')
			assert.strictEqual(Option.getOrThrow(yield* Effect.serviceOption(FetchHttpClient.RequestInit)).redirect, 'manual')
			return HttpServerResponse.text(body, {contentType: type, headers: {location: 'https://other.invalid'}, status})
		})
	)).runtime(5173)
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
	'an app that is still starting ends the probe without a failed step',
	Effect.fnUntraced(function* () {
		const spans = MutableList.make<Tracer.NativeSpan>()
		const tracer = Tracer.make({
			span: options => {
				const span = new Tracer.NativeSpan(options)
				MutableList.append(spans, span)
				return span
			}
		})
		yield* probe(503, 'service unavailable', 'text/plain').pipe(
			Effect.flip,
			Effect.provideContext(yield* Layer.build(Layer.provide(layerAnswers, Layer.succeed(Tracer.Tracer, tracer))))
		)
		assert.deepStrictEqual(
			Array.map(MutableList.toArray(spans), span =>
				Tuple.make(span.name, Predicate.isTagged(span.status, 'Ended') && Exit.isSuccess(span.status.exit))
			),
			[['Proxies.runtime', true]]
		)
	})
)

it.effect(
	'a site counts as served only at the address and port that both Caddy and its file name',
	Effect.fnUntraced(function* () {
		const row = Exposure.make({
			hostname: 'web.example.com',
			name: ExposureName.make('web'),
			owner: 'user:web.service',
			port: 5173,
			state: 'active'
		})
		const rows = [
			row,
			Exposure.make(Struct.assign(row, {port: 5174})),
			Exposure.make(Struct.assign(row, {hostname: 'example.com'}))
		]
		const file = '{\n}\n\nweb.example.com {\n\tencode\n\treverse_proxy 127.0.0.1:5173\n}\n'
		const loaded = Effect.succeed(HttpServerResponse.jsonUnsafe(LOADED))
		assert.deepStrictEqual(yield* (yield* answering(() => loaded, file)).served(rows), [row])
		assert.deepStrictEqual(yield* (yield* answering(() => loaded)).served(rows), [])
		const empty = Effect.succeed(HttpServerResponse.jsonUnsafe({admin: LOADED.admin}))
		assert.deepStrictEqual(yield* (yield* answering(() => empty, file)).served(rows), [])
	}, Effect.scoped)
)
