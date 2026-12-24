import {NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {
	Array,
	ConfigProvider,
	Effect,
	FileSystem,
	Function,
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
import {installRelease, runtimeUrls, updateRelease} from './update.ts'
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
const machine = Effect.fnUntraced(function* (options: {
	readonly published: readonly string[]
	readonly silent: readonly string[]
	readonly unloadable: readonly string[]
}) {
	const disk = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const home = yield* disk.makeTempDirectoryScoped()
	const root = path.join(home, '.deslop', 'app')
	const started = yield* Ref.make(Option.some('0.1.1'))
	const restarts = yield* Ref.make(0)
	const published = yield* Ref.make(options.published)
	const silent = yield* Ref.make(options.silent)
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
		yield* disk.writeFileString(path.join(folder, `v${version}`), '')
	})
	const linked = disk
		.readDirectory(path.join(root, 'current'))
		.pipe(
			Effect.option,
			Effect.map(Option.flatMap(Array.findFirst(String.startsWith('v')))),
			Effect.map(Option.map(String.slice(1)))
		)
	yield* install(path.join(root, 'releases/0.1.1/node_modules/@deslop/app'), '0.1.1')
	yield* disk.symlink(path.join(root, 'releases/0.1.1/node_modules/@deslop/app'), path.join(root, 'current'))
	const network = HttpClient.make(request =>
		Effect.gen(function* () {
			if (String.includes(request.url, 'registry.npmjs.org')) {
				// Only the list `npm install` itself asks for.
				assert.strictEqual(request.headers['accept'], 'application/json')
				return HttpClientResponse.fromWeb(
					request,
					HttpServerResponse.toWeb(
						HttpServerResponse.jsonUnsafe({
							versions: Array.groupBy(['0.0.0-stage', ...(yield* Ref.get(published))], Function.identity)
						})
					)
				)
			}
			const running = yield* Ref.get(started)
			if (
				Option.isNone(running) ||
				Array.contains([...options.unloadable, ...(yield* Ref.get(silent))], running.value) ||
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
	const process = {
		all: Stream.empty,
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
	}
	const spawner = ChildProcessSpawner.make(command =>
		step(
			Effect.gen(function* () {
				const args = Array.filter(
					Predicate.isTagged(command, 'StandardCommand') ? command.args : [],
					Predicate.isString
				)
				const staging = Array.findFirst(args, String.includes('.staging-'))
				const asked = pipe(
					args,
					Array.findFirst(String.startsWith('@deslop/app@')),
					Option.map(String.replace('@deslop/app@', ''))
				)
				if (Option.isSome(staging) && Option.isSome(asked)) {
					yield* install(path.join(staging.value, 'node_modules/@deslop/app'), asked.value)
				}
				if (Array.contains(args, 'restart')) {
					yield* Ref.update(restarts, Number.increment)
					yield* Ref.set(started, yield* linked)
				}
				const crashes = pipe(args, Array.flatMap(String.split('/')), Array.intersection(options.unloadable))
				return ChildProcessSpawner.makeHandle({
					...process,
					exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(crashes.length))
				})
			})
		)
	)
	const stepped: FileSystem.FileSystem = {
		...disk,
		copy: (...args) => step(disk.copy(...args)),
		makeTempDirectory: (...args) => step(disk.makeTempDirectory(...args)),
		// A folder is emptied in one step and deleted in the next, so a kill can leave an empty one.
		remove: (...args) =>
			step(disk.remove(path.join(args[0], 'node_modules'), {force: true, recursive: true})).pipe(
				Effect.when(Effect.succeed(args[1]?.recursive === true)),
				Effect.andThen(step(disk.remove(...args)))
			),
		rename: (...args) => step(disk.rename(...args)),
		symlink: (...args) => step(disk.symlink(...args))
	}
	const run = Effect.fnUntraced(
		function* (...urls: Addresses) {
			// The timer runs the updater of the release that is linked, so that one has to load.
			const updater = yield* linked
			if (Option.isNone(updater) || Array.contains(options.unloadable, updater.value)) return yield* Effect.die(updater)
			return yield* updateRelease('app', urls)
		},
		Effect.provideService(FileSystem.FileSystem, stepped),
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
		place: (version: string, from: string) =>
			installRelease('app', version, from).pipe(
				Effect.provideService(FileSystem.FileSystem, stepped),
				Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown({HOME: home}))
			),
		published,
		releases: disk.readDirectory(path.join(root, 'releases')),
		restarts,
		root,
		run,
		silent,
		started
	}
})

it.layer(NodeServices.layer)(test => {
	test.effect(
		'updates to a newer release, keeps the one before it and never installs an older one',
		Effect.fnUntraced(function* () {
			const app = yield* machine({published: ['0.1.2'], silent: [], unloadable: []})
			assert.include(yield* app.run(LOOPBACK), 'from 0.1.1 to 0.1.2')
			assert.deepStrictEqual(yield* app.releases, ['0.1.1', '0.1.2'])
			yield* Ref.set(app.published, ['0.1.9', '0.1.10', '0.1.3'])
			assert.include(yield* app.run(LOOPBACK), 'from 0.1.2 to 0.1.10')
			assert.deepStrictEqual(Array.sort(yield* app.releases, Order.String), ['0.1.10', '0.1.2'])
			yield* Ref.set(app.published, ['0.1.9'])
			assert.include(yield* app.run(LOOPBACK), '0.1.10 is current')
			assert.strictEqual(yield* Ref.get(app.restarts), 2)
		})
	)

	test.effect(
		'goes back from a release that does not serve and leaves it alone until a newer one is published',
		Effect.fnUntraced(function* () {
			const app = yield* machine({published: ['0.1.2'], silent: ['0.1.2'], unloadable: []})
			assert.instanceOf(yield* Effect.flip(app.run(LOOPBACK)), AppError)
			assert.deepStrictEqual(yield* Ref.get(app.started), Option.some('0.1.1'))
			assert.include(yield* app.run(LOOPBACK), '0.1.2 did not serve')
			assert.strictEqual(yield* Ref.get(app.restarts), 2)
			yield* Ref.set(app.published, ['0.1.3'])
			assert.include(yield* app.run(LOOPBACK), 'from 0.1.1 to 0.1.3')
		})
	)

	test.effect(
		'a release that served is never left for an older or a failed one, and a fix still reaches it',
		Effect.fnUntraced(function* () {
			const app = yield* machine({published: ['0.1.2'], silent: ['0.1.2'], unloadable: []})
			yield* Effect.flip(app.run(LOOPBACK))
			yield* Ref.set(app.silent, ['0.1.1', '0.1.2'])
			assert.instanceOf(yield* Effect.flip(app.run(LOOPBACK)), AppError)
			assert.deepStrictEqual(yield* Ref.get(app.started), Option.some('0.1.1'))
			yield* Ref.set(app.published, ['0.1.3'])
			assert.include(yield* app.run(LOOPBACK), 'from 0.1.1 to 0.1.3')
			yield* Ref.set(app.silent, ['0.1.3'])
			assert.instanceOf(yield* Effect.flip(app.run(LOOPBACK)), AppError)
			assert.deepStrictEqual(yield* Ref.get(app.started), Option.some('0.1.3'))
		})
	)

	test.effect(
		'a machine that is down does not cost a good release its place',
		Effect.fnUntraced(function* () {
			const app = yield* machine({published: ['0.1.2'], silent: ['0.1.1', '0.1.2'], unloadable: []})
			assert.instanceOf(yield* Effect.flip(app.run(LOOPBACK)), AppError)
			yield* Ref.set(app.silent, [])
			assert.include(yield* app.run(LOOPBACK), 'from 0.1.1 to 0.1.2')
		})
	)

	test.effect(
		'an install runs a copy in place of what was there, and one from the release that runs touches nothing, behind a link too',
		Effect.fnUntraced(function* () {
			const fs = yield* FileSystem.FileSystem
			const path = yield* Path.Path
			const app = yield* machine({published: ['0.1.2'], silent: [], unloadable: []})
			yield* app.run(LOOPBACK)
			const original = path.join(app.home, 'global/app')
			yield* app.install(original, '0.1.1')
			yield* app.place('0.1.1', original)
			yield* fs.remove(original, {recursive: true})
			assert.deepStrictEqual(yield* app.releases, ['0.1.1'])
			const release = path.join(app.root, 'current')
			const linked = path.join(app.home, 'linked')
			yield* fs.symlink(app.root, linked)
			yield* app.place('0.1.1', path.join(linked, 'current'))
			assert.isTrue(yield* fs.exists(path.join(release, 'v0.1.1')))
			assert.include(yield* app.run(LOOPBACK), 'from 0.1.1 to 0.1.2')
			assert.deepStrictEqual(yield* app.releases, ['0.1.1', '0.1.2'])
		})
	)

	for (const release of [
		{is: 'that serves', said: /0\.1\.2 is current/u, silent: []},
		{is: 'that does not answer', said: /0\.1\.2 (?:did|does) not serve/u, silent: ['0.1.2']}
	]) {
		test.effect(
			`an install of a release ${release.is}, killed at any step, leaves one the service can start and the timer goes on from there`,
			Effect.fnUntraced(function* () {
				const fs = yield* FileSystem.FileSystem
				const path = yield* Path.Path
				const seen = yield* Ref.make(0)
				for (const steps of Array.range(1, 40)) {
					const app = yield* machine({published: ['0.1.2'], silent: release.silent, unloadable: []})
					const original = path.join(app.home, 'global/app')
					yield* app.install(original, '0.1.2')
					yield* Ref.set(app.cut, steps)
					yield* Effect.exit(app.place('0.1.2', original))
					const killed = (yield* Ref.get(app.cut)) <= 0
					yield* Ref.set(app.cut, Infinity)
					assert.isTrue(yield* fs.exists(path.join(app.root, 'current', 'dist')), `step ${steps}`)
					yield* Effect.exit(app.run(LOOPBACK))
					const last = yield* Effect.catchTag(app.run(LOOPBACK), 'AppError', error => Effect.succeed(error.message))
					assert.isTrue(yield* fs.exists(path.join(app.root, 'current', 'dist')), `step ${steps}`)
					assert.match(last, release.said, `step ${steps}`)
					if (!killed) break
					yield* Ref.set(seen, steps)
				}
				assert.isAbove(yield* Ref.get(seen), 5)
			})
		)
	}

	test.effect(
		'installing the release that runs again leaves it where it is and mends its link',
		Effect.fnUntraced(function* () {
			const fs = yield* FileSystem.FileSystem
			const path = yield* Path.Path
			const app = yield* machine({published: ['0.1.1'], silent: [], unloadable: []})
			const original = path.join(app.home, 'global/app')
			yield* app.install(original, '0.1.1')
			// Installed through a link to its folder, which the updater cannot read a version from.
			const current = path.join(app.root, 'current')
			yield* fs.symlink(app.root, path.join(app.home, 'linked'))
			yield* fs.remove(current)
			yield* fs.symlink(path.join(app.home, 'linked/releases/0.1.1/node_modules/@deslop/app'), current)
			const before = yield* fs.stat(path.join(app.root, 'releases/0.1.1'))
			yield* app.place('0.1.1', original)
			assert.deepStrictEqual((yield* fs.stat(path.join(app.root, 'releases/0.1.1'))).ino, before.ino)
			assert.include(yield* app.run(LOOPBACK), '0.1.1 is current')
		})
	)

	// Two runs after the kill the machine has settled, wherever it struck: on the new release when that one serves, on the old one when it does not.
	for (const release of [
		{is: 'that serves', settled: {said: '0.1.2 is current', started: '0.1.2'}, silent: [], unloadable: []},
		{
			is: 'that does not answer',
			settled: {said: '0.1.2 did not serve', started: '0.1.1'},
			silent: ['0.1.2'],
			unloadable: []
		},
		{
			is: 'that cannot load',
			settled: {said: '0.1.2 did not serve', started: '0.1.1'},
			silent: [],
			unloadable: ['0.1.2']
		}
	]) {
		test.effect(
			`an update to a release ${release.is}, killed at any step, ends on one that does`,
			Effect.fnUntraced(function* () {
				const seen = yield* Ref.make(0)
				for (const steps of Array.range(1, 40)) {
					const app = yield* machine({published: ['0.1.2'], silent: release.silent, unloadable: release.unloadable})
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
				assert.isAbove(yield* Ref.get(seen), 7)
			})
		)
	}

	test.effect(
		'asks the next address only when nothing listens at the first',
		Effect.fnUntraced(function* () {
			const app = yield* machine({published: ['0.1.1'], silent: [], unloadable: []})
			assert.include(yield* app.run('http://silent:5101/api', LOOPBACK), '0.1.1 is current')
			// An answer, even a failing one, is the service's own: another instance on loopback never speaks for it.
			assert.instanceOf(yield* Effect.flip(app.run('http://busy:5101/api', LOOPBACK)), AppError)
		})
	)
})
