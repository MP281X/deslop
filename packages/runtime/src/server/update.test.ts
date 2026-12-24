import {NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {
	Array,
	ConfigProvider,
	Effect,
	FileSystem,
	Number,
	Option,
	Order,
	Path,
	Predicate,
	Ref,
	Sink,
	Stream,
	String,
	pipe
} from 'effect'

import {HttpClient, HttpClientError, HttpClientResponse, HttpServerResponse} from 'effect/http'
import {ChildProcessSpawner} from 'effect/process'
import {TestClock} from 'effect/testing'

import {AppError} from './process.ts'
import {runtimeUrls, updateRelease} from './update.ts'
import type {Addresses} from './update.ts'

const LOOPBACK = 'http://127.0.0.1:5101/api/runtime'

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

// A machine with one app installed: its files, what npm would install and what the service manager started last. `cut` counts down the steps that change something and kills the update after the last one, as SIGKILL would: nothing it does later reaches the machine, its own cleaning up included.
const machine = Effect.fnUntraced(function* (options: {readonly broken: readonly string[]; readonly latest: string}) {
	const disk = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const home = yield* disk.makeTempDirectoryScoped()
	const root = path.join(home, '.deslop', 'app')
	const started = yield* Ref.make(Option.some('0.1.1'))
	const restarts = yield* Ref.make(0)
	const latest = yield* Ref.make(options.latest)
	const cut = yield* Ref.make(Infinity)
	const step = Effect.fnUntraced(function* <A, E, R>(change: Effect.Effect<A, E, R>) {
		const left = yield* Ref.getAndUpdate(cut, Number.decrement)
		if (left <= 0) return yield* Effect.die('killed')
		const done = yield* change
		if (left === 1) return yield* Effect.die('killed')
		return done
	})
	const install = Effect.fnUntraced(function* (folder: string, version: string) {
		yield* disk.makeDirectory(path.join(folder, 'dist'), {recursive: true})
		yield* disk.writeFileString(path.join(folder, 'package.json'), `{"version":"${version}"}`)
		yield* disk.symlink(version, path.join(folder, 'version'))
	})
	yield* install(path.join(root, 'releases/0.1.1/node_modules/@deslop/app'), '0.1.1')
	yield* disk.symlink(path.join(root, 'releases/0.1.1/node_modules/@deslop/app'), path.join(root, 'current'))
	const network = HttpClient.make(request =>
		Effect.gen(function* () {
			if (String.includes(request.url, 'registry.npmjs.org')) {
				return HttpClientResponse.fromWeb(
					request,
					HttpServerResponse.toWeb(HttpServerResponse.jsonUnsafe({version: yield* Ref.get(latest)}))
				)
			}
			const running = yield* Ref.get(started)
			if (
				Option.isNone(running) ||
				Array.contains(options.broken, running.value) ||
				String.includes(request.url, 'silent')
			) {
				return yield* new HttpClientError.HttpClientError({reason: new HttpClientError.TransportError({request})})
			}
			return HttpClientResponse.fromWeb(
				request,
				HttpServerResponse.toWeb(
					String.includes(request.url, 'busy')
						? HttpServerResponse.empty({status: 503})
						: HttpServerResponse.jsonUnsafe({name: 'app', version: running.value})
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
	const spawner = ChildProcessSpawner.make(command =>
		step(
			Effect.gen(function* () {
				const staging = pipe(
					Predicate.isTagged(command, 'StandardCommand') ? command.args : [],
					Array.filter(Predicate.isString),
					Array.findFirst(String.includes('.staging-'))
				)
				if (Option.isSome(staging)) {
					yield* install(path.join(staging.value, 'node_modules/@deslop/app'), yield* Ref.get(latest))
				} else {
					yield* Ref.update(restarts, Number.increment)
					yield* Ref.set(started, yield* Effect.option(disk.readLink(path.join(root, 'current', 'version'))))
				}
				return exited
			})
		)
	)
	const run = Effect.fnUntraced(
		function* (...urls: Addresses) {
			return yield* updateRelease('app', urls)
		},
		Effect.provideService(FileSystem.FileSystem, {
			...disk,
			makeDirectory: (...args) => step(disk.makeDirectory(...args)),
			makeTempDirectory: (...args) => step(disk.makeTempDirectory(...args)),
			remove: (...args) => step(disk.remove(...args)),
			rename: (...args) => step(disk.rename(...args)),
			symlink: (...args) => step(disk.symlink(...args))
		}),
		Effect.provideService(HttpClient.HttpClient, network),
		Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
		Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown({HOME: home})),
		// A test clock that moves whenever real file operations have had the event loop, so a release's thirty-second window passes in milliseconds.
		running =>
			Effect.raceFirst(
				running,
				// oxlint-disable-next-line @deslop/lint/test-synchronization -- this drives the clock rather than waiting on a condition: the run's own result ends the race
				TestClock.withLive(Effect.sleep('1 millis')).pipe(Effect.andThen(TestClock.adjust('1 second')), Effect.forever)
			)
	)
	return {
		cut,
		home,
		install,
		latest,
		releases: disk.readDirectory(path.join(root, 'releases')),
		restarts,
		root,
		run,
		started
	}
})

it.layer(NodeServices.layer)(test => {
	test.effect(
		'updates to a newer release, keeps the one before it and never installs an older one',
		Effect.fnUntraced(function* () {
			const app = yield* machine({broken: [], latest: '0.1.2'})
			assert.include(yield* app.run(LOOPBACK), 'from 0.1.1 to 0.1.2')
			assert.deepStrictEqual(yield* app.releases, ['0.1.1', '0.1.2'])
			yield* Ref.set(app.latest, '0.1.10')
			assert.include(yield* app.run(LOOPBACK), 'from 0.1.2 to 0.1.10')
			assert.deepStrictEqual(Array.sort(yield* app.releases, Order.String), ['0.1.10', '0.1.2'])
			yield* Ref.set(app.latest, '0.1.9')
			assert.include(yield* app.run(LOOPBACK), '0.1.10 is current')
			assert.strictEqual(yield* Ref.get(app.restarts), 2)
		})
	)

	test.effect(
		'goes back from a release that does not serve and leaves it alone until a newer one is published',
		Effect.fnUntraced(function* () {
			const app = yield* machine({broken: ['0.1.2'], latest: '0.1.2'})
			assert.instanceOf(yield* Effect.flip(app.run(LOOPBACK)), AppError)
			assert.deepStrictEqual(yield* Ref.get(app.started), Option.some('0.1.1'))
			assert.include(yield* app.run(LOOPBACK), '0.1.2 did not serve')
			assert.strictEqual(yield* Ref.get(app.restarts), 2)
			yield* Ref.set(app.latest, '0.1.3')
			assert.include(yield* app.run(LOOPBACK), 'from 0.1.1 to 0.1.3')
		})
	)

	// Two runs after the kill the machine has settled, wherever it struck: on the new release when that one serves, on the old one when it does not.
	for (const release of [
		{broken: [], is: 'that serves', settled: {said: '0.1.2 is current', started: '0.1.2'}},
		{broken: ['0.1.2'], is: 'that does not serve', settled: {said: '0.1.2 did not serve', started: '0.1.1'}}
	]) {
		for (const outside of [false, true]) {
			test.effect(
				`an update to a release ${release.is}, killed at any step, ends on one that does, ${outside ? 'after an install' : 'after an update'}`,
				Effect.fnUntraced(function* () {
					const fs = yield* FileSystem.FileSystem
					const path = yield* Path.Path
					const seen = yield* Ref.make(0)
					for (const steps of Array.range(1, 40)) {
						const app = yield* machine({broken: release.broken, latest: '0.1.2'})
						if (outside) {
							const installed = path.join(app.home, 'global/app')
							yield* app.install(installed, '0.1.1')
							yield* fs.remove(path.join(app.root, 'releases'), {recursive: true})
							yield* fs.remove(path.join(app.root, 'current'))
							yield* fs.symlink(installed, path.join(app.root, 'current'))
						}
						yield* Ref.set(app.cut, steps)
						yield* Effect.exit(app.run(LOOPBACK))
						const killed = (yield* Ref.get(app.cut)) <= 0
						yield* Ref.set(app.cut, Infinity)
						yield* Effect.exit(app.run(LOOPBACK))
						const last = yield* app.run(LOOPBACK)
						assert.deepStrictEqual(yield* Ref.get(app.started), Option.some(release.settled.started), `step ${steps}`)
						assert.include(last, release.settled.said, `step ${steps}`)
						assert.isAtMost((yield* app.releases).length, 2)
						if (!killed) break
						yield* Ref.set(seen, steps)
					}
					assert.isAbove(yield* Ref.get(seen), 8)
				})
			)
		}
	}

	test.effect(
		'asks the next address only when nothing listens at the first',
		Effect.fnUntraced(function* () {
			const app = yield* machine({broken: [], latest: '0.1.1'})
			assert.include(yield* app.run('http://silent:5101/api', LOOPBACK), '0.1.1 is current')
			// An answer, even a failing one, is the service's own: another instance on loopback never speaks for it.
			assert.instanceOf(yield* Effect.flip(app.run('http://busy:5101/api', LOOPBACK)), AppError)
		})
	)
})
