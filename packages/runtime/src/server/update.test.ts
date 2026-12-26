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
	Record,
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
import {installRelease, updateRelease} from './update.ts'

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
	// What serves: the release's version, and the Node in its folder.
	const started = yield* Ref.make(Option.some('0.1.1'))
	const node = yield* Ref.make('26.1.0')
	const restarts = yield* Ref.make(0)
	// Whether the units are those of today, as written and as the service manager last read them.
	const units = yield* Ref.make({read: false, written: false})
	const published = yield* Ref.make(options.published)
	const silent = yield* Ref.make(options.silent)
	// Releases npm lists without their file.
	const absent = yield* Ref.make<readonly string[]>([])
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
	const linked = Effect.fnUntraced(function* (link: string) {
		return pipe(
			yield* Effect.option(disk.readDirectory(path.join(root, link))),
			Option.flatMap(Array.findFirst(String.startsWith('v'))),
			Option.map(String.slice(1))
		)
	})
	// A Node says its version where a real one is a program.
	const addNode = Effect.fnUntraced(function* (version: string) {
		const folder = path.join(home, '.vite-plus/js_runtime/node', version)
		yield* disk.makeDirectory(path.join(folder, 'bin'), {recursive: true})
		yield* disk.writeFileString(path.join(folder, 'bin/node'), version)
		yield* disk.makeDirectory(path.join(folder, 'lib/node_modules/npm/bin'), {recursive: true})
		yield* disk.writeFileString(path.join(folder, 'lib/node_modules/npm/bin/npm-cli.js'), '')
	})
	yield* addNode('26.1.0')
	const own = {file: path.join(home, '.vite-plus/js_runtime/node/26.1.0/bin/node'), version: '26.1.0'}
	// The units of the install name its Node.
	yield* disk.makeDirectory(path.join(home, '.config/systemd/user'), {recursive: true})
	yield* disk.writeFileString(
		path.join(home, '.config/systemd/user/deslop-app.service'),
		`[Service]\nExecStart="${own.file}" "${path.join(root, 'current/dist/server.js')}" "--domain" "example.org"\n`
	)
	const readUnits = Ref.update(units, state => ({...state, read: state.written}))
	const nodeOf = Effect.fnUntraced(function* (link: string) {
		if (!(yield* Ref.get(units)).read) return own.version
		assert.isTrue(yield* disk.exists(path.join(root, link, 'bin/node')))
		return pipe(
			yield* disk.readLink(path.join(root, link)),
			String.match(/\+(?<node>[\d.]+)/u),
			Option.flatMap(match => Option.fromUndefinedOr(match.groups?.['node'])),
			Option.getOrElse(Function.constant(own.version))
		)
	})
	yield* install(path.join(root, 'releases/0.1.1/node_modules/@deslop/app'), '0.1.1')
	yield* disk.symlink(path.join(root, 'releases/0.1.1/node_modules/@deslop/app'), path.join(root, 'current'))
	const network = HttpClient.make(request =>
		Effect.gen(function* () {
			if (String.includes(request.url, 'registry.npmjs.org')) {
				// Only the list `npm install` itself asks for.
				assert.strictEqual(request.headers['accept'], 'application/json')
				const versions = Array.groupBy(['0.0.0-stage', ...(yield* Ref.get(published))], Function.identity)
				return HttpClientResponse.fromWeb(
					request,
					HttpServerResponse.toWeb(
						HttpServerResponse.jsonUnsafe({
							time: Record.map(versions, Function.constant('1970-01-01T00:00:00.000Z')),
							versions
						})
					)
				)
			}
			assert.isUndefined(request.headers['traceparent'])
			const running = yield* Ref.get(started)
			if (
				Option.isNone(running) ||
				Array.isArrayNonEmpty(
					Array.intersection(
						[...options.unloadable, ...(yield* Ref.get(silent))],
						[running.value, yield* Ref.get(node)]
					)
				)
			) {
				return yield* new HttpClientError.HttpClientError({reason: new HttpClientError.TransportError({request})})
			}
			return HttpClientResponse.fromWeb(
				request,
				HttpServerResponse.toWeb(HttpServerResponse.jsonUnsafe({name: 'app', version: running.value}))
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
				const missing = Array.intersection(Option.toArray(asked), yield* Ref.get(absent))
				if (Option.isSome(staging) && Option.isSome(asked) && Array.isArrayEmpty(missing)) {
					yield* install(path.join(staging.value, 'node_modules/@deslop/app'), asked.value)
				}
				if (Array.contains(args, 'restart')) {
					yield* Ref.update(restarts, Number.increment)
					yield* Ref.set(started, yield* linked('current'))
					yield* Ref.set(node, yield* nodeOf('current'))
				}
				if (Array.contains(args, 'daemon-reload')) {
					yield* readUnits
				}
				const unread = yield* Ref.get(units)
				const crashes = pipe(
					// npm comes with the newest Node but runs on the updater's own.
					Option.isSome(asked) ? [] : args,
					Array.flatMap(String.split(/[/+]/u)),
					Array.dedupe,
					Array.intersection(options.unloadable)
				)
				return ChildProcessSpawner.makeHandle({
					...process,
					exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(crashes.length + missing.length)),
					stderr: Stream.encodeText(
						Stream.make(Array.isArrayNonEmpty(missing) ? 'npm error code E404\nnpm error 404 Not Found' : '')
					),
					stdout: Stream.encodeText(Stream.make(unread.read === unread.written ? '' : 'NeedDaemonReload=yes'))
				})
			})
		)
	)
	const stepped: FileSystem.FileSystem = {
		...disk,
		copy: (...args) => step(disk.copy(...args)),
		link: (...args) => step(disk.link(...args)),
		makeTempDirectory: (...args) => step(disk.makeTempDirectory(...args)),
		// A folder is emptied in one step and deleted in the next, so a kill can leave an empty one.
		remove: (...args) =>
			step(disk.remove(path.join(args[0], 'node_modules'), {force: true, recursive: true})).pipe(
				Effect.when(Effect.succeed(args[1]?.recursive === true)),
				Effect.andThen(step(disk.remove(...args)))
			),
		rename: (...args) =>
			step(
				Effect.andThen(
					disk.rename(...args),
					Ref.update(units, state => ({
						...state,
						written: state.written || String.endsWith(args[1], 'deslop-app.service')
					}))
				)
			),
		symlink: (...args) => step(disk.symlink(...args))
	}
	const onMachine = Effect.fnUntraced(
		function* <A, E, R>(work: Effect.Effect<A, E, R>) {
			return yield* work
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
	const run = Effect.fnUntraced(function* () {
		// The timer runs the updater of a release on its Node, so both have to load. A Node at fault takes it down too.
		const link = (yield* Ref.get(units)).read ? 'proven' : 'current'
		const updater = [...Option.toArray(yield* linked(link)), yield* nodeOf(link)]
		const nodes = Array.filter(options.silent, String.startsWith('26.'))
		const faults = Array.intersection(updater, [...options.unloadable, ...nodes])
		if (updater.length < 2 || Array.isArrayNonEmpty(faults)) return yield* Effect.die(updater)
		return yield* onMachine(updateRelease('app', '5101', own))
	})
	return {
		absent,
		addNode,
		cut,
		home,
		install,
		node,
		place: (version: string, packageRoot: string) =>
			onMachine(installRelease('app', '5101', ['--domain', 'example.org'], {packageRoot, program: own, version})),
		published,
		releases: disk.readDirectory(path.join(root, 'releases')),
		restarts,
		root,
		run,
		silent,
		started,
		units
	}
})

it.layer(NodeServices.layer)(test => {
	test.effect(
		'updates to a newer release, keeps the one before it and never installs an older one',
		Effect.fnUntraced(function* () {
			const app = yield* machine({published: ['0.1.2'], silent: [], unloadable: []})
			assert.include(yield* app.run(), 'to 0.1.2+26.1.0')
			assert.deepStrictEqual(yield* app.releases, ['0.1.1', '0.1.2+26.1.0'])
			yield* Ref.set(app.published, ['0.1.9', '0.1.10', '0.1.3'])
			assert.include(yield* app.run(), 'from 0.1.2+26.1.0 to 0.1.10+26.1.0')
			assert.deepStrictEqual(Array.sort(yield* app.releases, Order.String), ['0.1.10+26.1.0', '0.1.2+26.1.0'])
			yield* Ref.set(app.published, ['0.1.9'])
			assert.include(yield* app.run(), '0.1.10 is current')
			assert.strictEqual(yield* Ref.get(app.restarts), 2)
		})
	)

	test.effect(
		'goes back from a release that does not serve and leaves it alone until a newer one is published',
		Effect.fnUntraced(function* () {
			const app = yield* machine({published: ['0.1.2'], silent: ['0.1.2'], unloadable: []})
			assert.instanceOf(yield* Effect.flip(app.run()), AppError)
			assert.deepStrictEqual(yield* Ref.get(app.started), Option.some('0.1.1'))
			assert.include(yield* app.run(), 'from 0.1.1 to 0.1.1+26.1.0')
			assert.include(yield* app.run(), '0.1.2 did not serve')
			assert.strictEqual(yield* Ref.get(app.restarts), 3)
			yield* Ref.set(app.published, ['0.1.3'])
			assert.include(yield* app.run(), 'to 0.1.3+26.1.0')
		})
	)

	test.effect(
		'waits an hour for the file of a release npm already lists, unless nothing serves meanwhile',
		Effect.fnUntraced(function* () {
			const app = yield* machine({published: ['0.1.2'], silent: [], unloadable: []})
			yield* Ref.set(app.absent, ['0.1.2'])
			assert.include(yield* app.run(), "0.1.2 is not on npm's servers yet; 0.1.1 stays")
			assert.deepStrictEqual(yield* app.releases, ['0.1.1'])
			yield* Ref.set(app.silent, ['0.1.1'])
			assert.instanceOf(yield* Effect.flip(app.run()), AppError)
			yield* Ref.set(app.silent, [])
			yield* TestClock.adjust('1 hour')
			assert.instanceOf(yield* Effect.flip(app.run()), AppError)
			yield* Ref.set(app.absent, [])
			assert.include(yield* app.run(), 'to 0.1.2+26.1.0')
		})
	)

	test.effect(
		'a release that served is never left for an older or a failed one, and a fix still reaches it',
		Effect.fnUntraced(function* () {
			const app = yield* machine({published: ['0.1.2'], silent: ['0.1.2'], unloadable: []})
			yield* Effect.flip(app.run())
			yield* Ref.set(app.silent, ['0.1.1', '0.1.2+26.1.0'])
			assert.instanceOf(yield* Effect.flip(app.run()), AppError)
			assert.deepStrictEqual(yield* Ref.get(app.started), Option.some('0.1.1'))
			yield* Ref.set(app.published, ['0.1.3'])
			assert.include(yield* app.run(), 'to 0.1.3+26.1.0')
			yield* Ref.set(app.silent, ['0.1.3'])
			assert.instanceOf(yield* Effect.flip(app.run()), AppError)
			assert.deepStrictEqual(yield* Ref.get(app.started), Option.some('0.1.3'))
		})
	)

	test.effect(
		'a machine that is down does not cost a good release its place',
		Effect.fnUntraced(function* () {
			const app = yield* machine({published: ['0.1.2'], silent: ['0.1.1', '0.1.2'], unloadable: []})
			assert.instanceOf(yield* Effect.flip(app.run()), AppError)
			yield* Ref.set(app.silent, [])
			assert.include(yield* app.run(), 'to 0.1.2+26.1.0')
		})
	)

	test.effect(
		'an install runs a copy in place of what was there, and one from the release that runs touches nothing, behind a link too',
		Effect.fnUntraced(function* () {
			const fs = yield* FileSystem.FileSystem
			const path = yield* Path.Path
			const app = yield* machine({published: ['0.1.2'], silent: [], unloadable: []})
			yield* app.run()
			const original = path.join(app.home, 'global/app')
			yield* app.install(original, '0.1.1')
			yield* app.place('0.1.1', original)
			yield* fs.remove(original, {recursive: true})
			assert.deepStrictEqual(yield* app.releases, ['0.1.1+26.1.0', '0.1.2+26.1.0'])
			const release = path.join(app.root, 'current')
			const linked = path.join(app.home, 'linked')
			yield* fs.symlink(app.root, linked)
			yield* app.place('0.1.1', path.join(linked, 'current'))
			assert.isTrue(yield* fs.exists(path.join(release, 'v0.1.1')))
			assert.include(yield* app.run(), 'to 0.1.2+26.1.0')
			assert.deepStrictEqual(yield* app.releases, ['0.1.1+26.1.0', '0.1.2+26.1.0'])
		})
	)

	for (const release of [
		{is: 'that serves', said: /0\.1\.2 is current/u, silent: []},
		{is: 'that does not answer', said: /0\.1\.2(?:\+26\.1\.0)? (?:did|does) not serve/u, silent: ['0.1.2']}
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
					yield* Effect.replicateEffect(Effect.exit(app.run()), 3, {discard: true})
					const last = yield* Effect.catchTag(app.run(), 'AppError', error => Effect.succeed(error.message))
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
			yield* app.place('0.1.1', original)
			// Installed through a link to its folder, which the updater cannot read a version from.
			const current = path.join(app.root, 'current')
			yield* fs.symlink(app.root, path.join(app.home, 'linked'))
			yield* fs.remove(current)
			yield* fs.symlink(path.join(app.home, 'linked/releases/0.1.1+26.1.0/node_modules/@deslop/app'), current)
			const release = path.join(app.root, 'releases/0.1.1+26.1.0')
			const before = yield* fs.stat(release)
			yield* app.place('0.1.1', original)
			assert.deepStrictEqual((yield* fs.stat(release)).ino, before.ino)
			assert.include(yield* app.run(), '0.1.1 is current')
		})
	)

	test.effect(
		'follows a newer Node with a release or without one, in one start, and keeps its own once Vite+ has none',
		Effect.fnUntraced(function* () {
			const fs = yield* FileSystem.FileSystem
			const path = yield* Path.Path
			const app = yield* machine({published: ['0.1.2'], silent: [], unloadable: []})
			yield* app.addNode('26.10.0')
			assert.include(yield* app.run(), 'to 0.1.2+26.10.0')
			assert.strictEqual(yield* Ref.get(app.restarts), 1)
			yield* app.addNode('26.9.0')
			assert.include(yield* app.run(), 'is current')
			yield* app.addNode('26.11.0')
			assert.include(yield* app.run(), 'from 0.1.2+26.10.0 to 0.1.2+26.11.0')
			assert.strictEqual(yield* Ref.get(app.restarts), 2)
			yield* fs.remove(path.join(app.home, '.vite-plus'), {recursive: true})
			assert.isTrue(yield* fs.exists(path.join(app.root, 'current/bin/node')))
			yield* app.addNode('26.10.0')
			yield* Ref.set(app.published, ['0.1.3'])
			assert.include(yield* app.run(), 'to 0.1.3+26.11.0')
		})
	)

	test.effect(
		'a Node that does not serve is left for good, and holds back neither releases nor the next Node',
		Effect.fnUntraced(function* () {
			const app = yield* machine({published: ['0.1.1'], silent: ['26.2.0'], unloadable: []})
			yield* app.addNode('26.2.0')
			assert.instanceOf(yield* Effect.flip(app.run()), AppError)
			assert.strictEqual(yield* Ref.get(app.node), '26.1.0')
			assert.include(yield* app.run(), 'from 0.1.1 to 0.1.1+26.1.0')
			assert.include(yield* app.run(), '0.1.1 is current')
			yield* Ref.set(app.published, ['0.1.2'])
			assert.include(yield* app.run(), 'to 0.1.2+26.1.0')
			assert.strictEqual(yield* Ref.get(app.restarts), 4)
			yield* app.addNode('26.3.0')
			assert.include(yield* app.run(), 'to 0.1.2+26.3.0')
		})
	)

	// Whichever of the two is at fault, and wherever the kill struck, the other one is running once the rounds have settled, and the next round starts nothing.
	for (const fault of [
		{of: 'neither', settled: '0.1.2 on 26.2.0', silent: [], unloadable: []},
		{of: 'a release that does not answer', settled: '0.1.1 on 26.2.0', silent: ['0.1.2'], unloadable: []},
		{of: 'a release that cannot load', settled: '0.1.1 on 26.2.0', silent: [], unloadable: ['0.1.2']},
		{of: 'a Node that does not answer', settled: '0.1.2 on 26.1.0', silent: ['26.2.0'], unloadable: []},
		{of: 'a Node that cannot load', settled: '0.1.2 on 26.1.0', silent: [], unloadable: ['26.2.0']}
	]) {
		for (const by of ['update', 'install']) {
			test.effect(
				`a release and a Node that arrive together, at fault ${fault.of}, settle after an ${by} killed at any step`,
				Effect.fnUntraced(function* () {
					const path = yield* Path.Path
					const seen = yield* Ref.make(0)
					for (const steps of Array.range(1, 60)) {
						const app = yield* machine({published: ['0.1.2'], silent: fault.silent, unloadable: fault.unloadable})
						if (by === 'install') {
							yield* Ref.set(app.published, ['0.1.1'])
							yield* app.run()
							yield* Ref.set(app.published, ['0.1.2'])
						}
						yield* app.addNode('26.2.0')
						const original = path.join(app.home, 'global/app')
						yield* app.install(original, '0.1.2')
						yield* Ref.set(app.cut, steps)
						yield* Effect.exit(by === 'update' ? app.run() : app.place('0.1.2', original))
						const killed = (yield* Ref.get(app.cut)) <= 0
						yield* Ref.set(app.cut, Infinity)
						yield* Effect.replicateEffect(Effect.exit(app.run()), 5, {discard: true})
						const restarts = yield* Ref.get(app.restarts)
						yield* app.run()
						const release = Option.getOrElse(yield* Ref.get(app.started), Function.constant('nothing'))
						assert.strictEqual(`${release} on ${yield* Ref.get(app.node)}`, fault.settled, `step ${steps}`)
						assert.strictEqual(yield* Ref.get(app.restarts), restarts, `step ${steps}`)
						assert.deepStrictEqual(yield* Ref.get(app.units), {read: true, written: true}, `step ${steps}`)
						if (!killed) break
						yield* Ref.set(seen, steps)
					}
					assert.isAbove(yield* Ref.get(seen), 7)
				})
			)
		}
	}

	// A few runs after the kill the machine has settled, wherever it struck: on the new release when that one serves, on the old one when it does not.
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
					yield* Effect.exit(app.run())
					const killed = (yield* Ref.get(app.cut)) <= 0
					yield* Ref.set(app.cut, Infinity)
					yield* Effect.replicateEffect(Effect.exit(app.run()), 3, {discard: true})
					const last = yield* app.run()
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
})
