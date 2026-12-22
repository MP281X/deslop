import {NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {ConfigProvider, Effect, FileSystem, Number, Option, Path, Ref, Sink, Stream, String} from 'effect'

import {HttpClient, HttpClientError, HttpClientResponse, HttpServerResponse} from 'effect/http'
import {ChildProcessSpawner} from 'effect/process'
import {TestClock} from 'effect/testing'

import {AppError} from './process.ts'
import {runtimeUrls, updateRelease} from './update.ts'
import type {Addresses} from './update.ts'

it.effect(
	'asks a wildcard or IPv6 listener on an address a URL can name',
	Effect.fnUntraced(function* () {
		assert.deepStrictEqual(
			[
				yield* runtimeUrls('127.0.0.1', '5101', Option.some('example.test')),
				yield* runtimeUrls('0.0.0.0', '5101', Option.some('example.test')),
				yield* runtimeUrls('::', '5101', Option.some('example.test')),
				yield* runtimeUrls('::1', '5101', Option.some('example.test')),
				yield* runtimeUrls('localhost', '5101', Option.some('example.test'))
			],
			[
				['http://127.0.0.1:5101/api/runtime'],
				['http://127.0.0.1:5101/api/runtime'],
				['http://[::1]:5101/api/runtime'],
				['http://[::1]:5101/api/runtime'],
				['http://localhost:5101/api/runtime']
			]
		)
		// Without a domain, the app may listen on loopback alone.
		assert.deepStrictEqual(yield* runtimeUrls('::', '5101', Option.none()), [
			'http://[::1]:5101/api/runtime',
			'http://127.0.0.1:5101/api/runtime'
		])
		assert.strictEqual((yield* Effect.flip(runtimeUrls('bad host', '5101', Option.none())))._tag, 'AppError')
	})
)

// A service whose releases 0.1.1 and 0.1.2 are on disk, whose 0.1.2 never answers; `restarts` counts what the service manager was asked.
const service = Effect.fnUntraced(function* (links: {
	readonly current: string
	readonly latest?: string
	readonly unconfirmed: string
	readonly urls?: Addresses
}) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const home = yield* fs.makeTempDirectoryScoped()
	const root = path.join(home, '.deslop', 'app')
	for (const version of ['0.1.1', '0.1.2']) {
		yield* fs.makeDirectory(path.join(root, 'releases', version, 'dist'), {recursive: true})
		yield* fs.writeFileString(path.join(root, 'releases', version, 'package.json'), `{"version":"${version}"}`)
		yield* fs.writeFileString(path.join(root, 'releases', version, 'dist', 'server.js'), '')
	}
	yield* fs.symlink(path.join(root, 'releases', links.current), path.join(root, 'current'))
	yield* fs.symlink(path.join(root, 'releases', '0.1.1'), path.join(root, 'serving'))
	yield* fs.writeFileString(path.join(root, 'unconfirmed'), links.unconfirmed)
	const restarts = yield* Ref.make(0)
	const apple = HttpClient.make(request =>
		Effect.gen(function* () {
			if (String.includes(request.url, 'registry.npmjs.org')) {
				return HttpClientResponse.fromWeb(
					request,
					HttpServerResponse.toWeb(HttpServerResponse.jsonUnsafe({version: links.latest ?? '0.1.2'}))
				)
			}
			if (String.includes(request.url, 'silent')) {
				return yield* new HttpClientError.HttpClientError({reason: new HttpClientError.TransportError({request})})
			}
			// oxlint-disable-next-line @deslop/lint/recover-named-failures -- the fixture made this link; a stub Apple has no failure of its own to report
			const running = path.basename(yield* Effect.orDie(fs.readLink(path.join(root, 'current'))))
			return HttpClientResponse.fromWeb(
				request,
				HttpServerResponse.toWeb(
					running === '0.1.2' || String.includes(request.url, 'busy')
						? HttpServerResponse.empty({status: 503})
						: HttpServerResponse.jsonUnsafe({name: 'app', version: running})
				)
			)
		})
	)
	const exited = ChildProcessSpawner.makeHandle({
		all: Stream.empty,
		exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(0)),
		exitStatus: Effect.die('unused'),
		getInputFd: () => Sink.drain,
		getOutputFd: () => Stream.empty,
		isRunning: Effect.succeed(false),
		kill: () => Effect.void,
		pid: ChildProcessSpawner.ProcessId(1),
		stderr: Stream.empty,
		stdin: Sink.drain,
		stdout: Stream.empty,
		unref: Effect.die('unused')
	})
	const spawner = ChildProcessSpawner.make(
		Effect.fnUntraced(function* () {
			yield* Ref.update(restarts, Number.increment)
			return exited
		})
	)
	return {
		restarts,
		root,
		run: updateRelease('app', links.urls ?? ['http://127.0.0.1:5101/api/runtime']).pipe(
			Effect.provideService(HttpClient.HttpClient, apple),
			Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
			Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown({HOME: home}))
		)
	}
})

// The test clock moves a second whenever real file operations have had the event loop, so a release's thirty-second window passes in milliseconds.
function settle<A, E, R>(run: Effect.Effect<A, E, R>) {
	return Effect.raceFirst(
		run,
		// oxlint-disable-next-line @deslop/lint/test-synchronization -- this drives the clock rather than waiting on a condition: the run's own result ends the race
		TestClock.withLive(Effect.sleep('5 millis')).pipe(Effect.andThen(TestClock.adjust('1 second')), Effect.forever)
	)
}

it.layer(NodeServices.layer)(test => {
	test.effect(
		'does not install an older registry version over a serving release',
		Effect.fnUntraced(function* () {
			const app = yield* service({current: '0.1.1', latest: '0.0.12', unconfirmed: '0.1.2'})
			assert.include(yield* settle(app.run), '0.1.1 stays')
			assert.strictEqual(yield* Ref.get(app.restarts), 0)
		})
	)

	test.effect(
		'leaves a release that failed to serve alone until a newer one is published',
		Effect.fnUntraced(function* () {
			const app = yield* service({current: '0.1.1', unconfirmed: '0.1.2'})
			assert.include(yield* settle(app.run), '0.1.2 did not serve')
			assert.strictEqual(yield* Ref.get(app.restarts), 0)
		})
	)

	test.effect(
		'after an update killed mid-promotion, restarts the release that served rather than the unconfirmed one',
		Effect.fnUntraced(function* () {
			const app = yield* service({current: '0.1.2', unconfirmed: '0.1.2'})
			const path = yield* Path.Path
			assert.include(yield* settle(app.run), '0.1.2 did not serve')
			assert.strictEqual(yield* Ref.get(app.restarts), 1)
			assert.strictEqual(
				path.basename(yield* (yield* FileSystem.FileSystem).readLink(path.join(app.root, 'current'))),
				'0.1.1'
			)
		})
	)

	test.effect(
		'asks the next address only when nothing listens at the first',
		Effect.fnUntraced(function* () {
			const loopback = 'http://127.0.0.1:5101/api/runtime'
			const silent = yield* service({
				current: '0.1.2',
				unconfirmed: '0.1.2',
				urls: ['http://silent:5101/api', loopback]
			})
			assert.include(yield* settle(silent.run), '0.1.2 did not serve')
			// An answer, even a failing one, is the service's own: another instance on loopback never speaks for it.
			const busy = yield* service({current: '0.1.2', unconfirmed: '0.1.2', urls: ['http://busy:5101/api', loopback]})
			assert.instanceOf(yield* Effect.flip(settle(busy.run)), AppError)
		})
	)
})
