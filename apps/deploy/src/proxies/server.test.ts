import {assert, it} from '@effect/vitest'

import {
	Array,
	ConfigProvider,
	Context,
	Data,
	Effect,
	Exit,
	Fiber,
	FileSystem,
	Function,
	Layer,
	MutableHashMap,
	MutableList,
	MutableRef,
	Option,
	Path,
	Predicate,
	Sink,
	Stream,
	Struct,
	Tracer,
	Tuple
} from 'effect'

import {FetchHttpClient, HttpClient, HttpClientResponse, HttpServerResponse} from 'effect/http'
import {ChildProcessSpawner} from 'effect/process'
import {TestClock} from 'effect/testing'

import {ToolPath} from '@deslop/runtime/server/process'
import {layerAnswers} from '@deslop/runtime/shared/spans'

import {Proxies} from './server.ts'

import {Exposure} from '#exposures/contract.ts'
import {ExposureName} from '#inventory/contract.ts'

const Status = Data.taggedEnum<ChildProcessSpawner.ExitStatus>()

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
	'Caddy’s file loses a withdrawn site and gains no new one when Caddy refuses or fails to load',
	Effect.fnUntraced(function* () {
		const files = MutableHashMap.empty<string, string>()
		const failing = MutableRef.make('nothing')
		const web = Exposure.make({
			hostname: 'web.example.com',
			name: ExposureName.make('web'),
			owner: 'user:web.service',
			port: 5173,
			state: 'active'
		})
		const other = Exposure.make(Struct.assign(web, {hostname: 'other.example.com', name: ExposureName.make('other')}))
		const proxies = Context.get(
			yield* Proxies.layer('/fixture').pipe(
				Layer.provide(
					Layer.mergeAll(
						FetchHttpClient.layer,
						Layer.succeed(
							ChildProcessSpawner.ChildProcessSpawner,
							ChildProcessSpawner.make(command => {
								const fails =
									Predicate.isTagged(command, 'StandardCommand') &&
									Array.contains(command.args, MutableRef.get(failing))
								const code = ChildProcessSpawner.ExitCode(fails ? 1 : 0)
								return Effect.succeed(
									ChildProcessSpawner.makeHandle({
										all: Stream.empty,
										exitCode: Effect.succeed(code),
										exitStatus: Effect.succeed(Status.Exited({code})),
										getInputFd: Function.constant(Sink.drain),
										getOutputFd: Function.constant(Stream.empty),
										isRunning: Effect.succeed(false),
										kill: () => Effect.void,
										pid: ChildProcessSpawner.ProcessId(1),
										stderr: Stream.empty,
										stdin: Sink.drain,
										stdout: Stream.empty,
										unref: Effect.succeed(Effect.void)
									})
								)
							})
						),
						Layer.succeed(
							FileSystem.FileSystem,
							FileSystem.makeNoop({
								chmod: () => Effect.void,
								exists: file => Effect.succeed(MutableHashMap.has(files, file)),
								makeDirectory: () => Effect.void,
								makeTempFileScoped: () => Effect.succeed('/fixture/Caddyfile.staged'),
								readDirectory: () => Effect.succeed([]),
								readFileString: file => Effect.sync(() => Option.getOrThrow(MutableHashMap.get(files, file))),
								rename: (from, to) =>
									Effect.sync(() => {
										MutableHashMap.set(files, to, Option.getOrThrow(MutableHashMap.get(files, from)))
									}),
								writeFileString: (file, text) => Effect.sync(() => MutableHashMap.set(files, file, text))
							})
						),
						Layer.succeed(ToolPath, () => Effect.succeed('/fixture/caddy-binary')),
						ConfigProvider.layer(ConfigProvider.fromUnknown({HOME: '/home/fixture'})),
						Path.layer
					)
				),
				Layer.build
			),
			Proxies
		)
		yield* proxies.apply([web])
		assert.deepStrictEqual(yield* proxies.served([web, other, Exposure.make(Struct.assign(web, {port: 5174}))]), [web])
		MutableRef.set(failing, 'validate')
		assert.isTrue(yield* Effect.isFailure(proxies.apply([other])))
		assert.deepStrictEqual(yield* proxies.served([web, other]), [])
		MutableRef.set(failing, 'reload')
		const reload = yield* Effect.forkChild(Effect.exit(proxies.apply([other])))
		yield* TestClock.adjust('3 seconds')
		assert.isTrue(Exit.isFailure(yield* Fiber.join(reload)))
		assert.deepStrictEqual(yield* proxies.served([web, other]), [])
		MutableRef.set(failing, 'nothing')
		yield* proxies.apply([other])
		assert.deepStrictEqual(yield* proxies.served([web, other]), [other])
	}, Effect.scoped)
)
