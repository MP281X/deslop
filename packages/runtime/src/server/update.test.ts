import {NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {Array, ConfigProvider, Effect, FileSystem, Option, Path, Predicate, Ref, Sink, Stream, String} from 'effect'

import {HttpClient, HttpClientResponse, HttpServerResponse} from 'effect/http'
import {ChildProcessSpawner} from 'effect/process'

import {updateRelease, withLifecycleLock} from './update.ts'

it.layer(NodeServices.layer)(test => {
	test.effect(
		'skips a busy timer turn without admitting a second writer or swallowing the next failure',
		Effect.fnUntraced(function* () {
			const home = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
			const timer = withLifecycleLock('app', Option.some(false))
			const manual = withLifecycleLock('app')
			yield* Effect.provideService(
				Effect.gen(function* () {
					const [skipped, refused] = yield* manual(
						Effect.all([timer(Effect.succeed(true)), Effect.isFailure(manual(Effect.void))], {concurrency: 1})
					)
					assert.isFalse(skipped)
					assert.isTrue(refused)
					assert.isTrue(yield* timer(Effect.succeed(true)))
					assert.strictEqual(yield* Effect.flip(timer(Effect.fail('failed'))), 'failed')
				}),
				ConfigProvider.ConfigProvider,
				ConfigProvider.fromUnknown({HOME: home})
			)
		})
	)

	test.effect(
		'keeps current through a partial download and a failed launch, then takes the newest stable release',
		Effect.fnUntraced(function* () {
			const fs = yield* FileSystem.FileSystem
			const path = yield* Path.Path
			const home = yield* fs.makeTempDirectoryScoped()
			const root = path.join(home, '.deslop/app')
			const current = path.join(root, 'current')
			const original = path.join(root, 'releases/0.1.1+26.1.0/node_modules/@deslop/app')
			yield* fs.makeDirectory(original, {recursive: true})
			yield* fs.symlink(original, current)
			const node = path.join(home, '.vite-plus/js_runtime/node/26.1.0')
			yield* fs.makeDirectory(path.join(node, 'bin'), {recursive: true})
			yield* fs.makeDirectory(path.join(node, 'lib/node_modules/npm/bin'), {recursive: true})
			const file = path.join(node, 'bin/node')
			yield* fs.writeFileString(file, 'node')
			yield* fs.writeFileString(path.join(node, 'lib/node_modules/npm/bin/npm-cli.js'), '')
			const network = HttpClient.make(request =>
				Effect.succeed(
					HttpClientResponse.fromWeb(
						request,
						HttpServerResponse.toWeb(
							HttpServerResponse.jsonUnsafe({
								time: {'0.1.10': '1970-01-01T00:00:00.000Z'},
								versions: {'0.1.9': {}, '0.1.10': {}, '0.2.0-beta': {}}
							})
						)
					)
				)
			)
			const fail = yield* Ref.make('install')
			const spawner = ChildProcessSpawner.make(
				Effect.fnUntraced(function* (command) {
					const args = Array.filter(
						Predicate.isTagged(command, 'StandardCommand') ? command.args : [],
						Predicate.isString
					)
					const staging = Array.findFirst(args, String.includes('.staging-'))
					const installing = Array.contains(args, 'install')
					if (installing) {
						assert.include(args, '@deslop/app@0.1.10')
						yield* fs.makeDirectory(path.join(Option.getOrThrow(staging), 'node_modules/@deslop/app'), {
							recursive: true
						})
					}
					assert.strictEqual(yield* fs.readLink(current), original)
					const failed = Array.contains(args, yield* Ref.get(fail))
					return ChildProcessSpawner.makeHandle({
						all: Stream.empty,
						exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(failed ? 1 : 0)),
						exitStatus: Effect.die('unused'),
						getInputFd: () => Sink.drain,
						getOutputFd: () => Stream.empty,
						isRunning: Effect.succeed(false),
						kill: () => Effect.void,
						pid: ChildProcessSpawner.ProcessId(1),

						stderr: Stream.encodeText(Stream.make(installing ? 'npm error code E404' : 'cannot load')),
						stdin: Sink.drain,
						stdout: Stream.empty,
						unref: Effect.die('unused')
					})
				})
			)
			function check(version: string) {
				return updateRelease('app', version, {file, version: '26.1.0'}).pipe(
					Effect.provideService(HttpClient.HttpClient, network),
					Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
					Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown({HOME: home}))
				)
			}
			assert.isFalse(yield* check('0.1.1'))
			assert.strictEqual(yield* fs.readLink(current), original)
			yield* Ref.set(fail, '--version')
			assert.isTrue(yield* Effect.isFailure(check('0.1.1')))
			assert.strictEqual(yield* fs.readLink(current), original)
			yield* Ref.set(fail, 'none')
			assert.isTrue(yield* check('0.1.1'))
			assert.strictEqual(
				yield* fs.readLink(current),
				path.join(root, 'releases/0.1.10+26.1.0/node_modules/@deslop/app')
			)
			assert.isFalse(yield* check('0.1.10'))
		})
	)
})
