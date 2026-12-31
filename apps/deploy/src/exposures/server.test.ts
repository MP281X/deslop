import {NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import type {Record} from 'effect'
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
	MutableRef,
	Number,
	Option,
	Predicate,
	Sink,
	Stream,
	String,
	Struct,
	Tracer,
	pipe
} from 'effect'

import {HttpClient, HttpClientError, HttpClientResponse, HttpServerResponse} from 'effect/http'
import {ChildProcessSpawner} from 'effect/process'
import {TestClock} from 'effect/testing'

import {Origins, originsOn} from '@deslop/runtime/server/origins'
import {ToolPath} from '@deslop/runtime/server/process'
import {layerDataStore} from '@deslop/runtime/server/store'

import {ExposeInput} from './contract.ts'
import {Exposures} from './server.ts'

import {ExposureName} from '#inventory/contract.ts'

const NAMES: Record<string, string> = {'5104': 'opm', '5108': 'stash'}
// The service each main process runs in.
const UNITS: Record<string, string> = {
	'/proc/41/cgroup': 'deslop-stash.service',
	'/proc/42/cgroup': 'deslop-opm.service',
	'/proc/43/cgroup': 'deslop-stash.service'
}

const Status = Data.taggedEnum<ChildProcessSpawner.ExitStatus>()

const STASH = ExposeInput.make({name: ExposureName.make('stash'), port: 5108})
const OPM = ExposeInput.make({name: ExposureName.make('opm'), port: 5104})

// This process holds this port through a socket of its own: the line `ss` prints for it and the row in the kernel's own table.
function held(app: ExposeInput, pid: number, socket = pid) {
	return {
		line: `0 511 127.0.0.1:${app.port} 0.0.0.0:* users:(("node",pid=${pid},fd=1))`,
		pid,
		port: app.port,
		row: `   0: 0100007F:${String.toUpperCase(app.port.toString(16))} 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 ${socket} 1 0 100 0 0 10 0`
	}
}

// Caddy's own configuration for a file, as far as Deploy reads it.
function configOf(file: string) {
	return `{"apps":{"http":{"servers":{"srv0":{"routes":[${pipe(
		String.matchAll(
			file,
			/^(?<host>\S+) \{\n\tencode\n\treverse_proxy (?<dial>\S+) \{[^}]*health_body `"name":"(?<name>[^"]+)"`/gmu
		),
		Array.fromIterable,
		Array.map(
			site =>
				`{"handle":[{"routes":[{"handle":[{"health_checks":{"active":{"expect_body":"\\"name\\":\\"${site.groups?.['name'] ?? ''}\\""}},"upstreams":[{"dial":"${site.groups?.['dial'] ?? ''}"}]}]}]}],"match":[{"host":["${site.groups?.['host'] ?? ''}"]}]}`
		),
		Array.join(',')
	)}]}}}}}`
}

// A machine whose services run Stash as process 41 and OPM as 42, and the Deploy on it, which `start` starts again on the same data. Its files are in memory, so the test's clock alone moves it.
const machine = Effect.fnUntraced(function* () {
	const directory = yield* Effect.flatMap(FileSystem.FileSystem, fs => fs.makeTempDirectoryScoped())
	const files = MutableHashMap.empty<string, string>()
	const caddy = MutableRef.make({config: '', loads: 0, well: true})
	const sockets = MutableRef.make([held(STASH, 41), held(OPM, 42)])
	const hosts = MutableRef.make<Readonly<Record<string, string>>>({})
	const readable = MutableRef.make(true)
	const silent = MutableRef.make(Array.empty<number>())
	const commands = MutableRef.make(Array.empty<readonly string[]>())
	// What runs in Stash's service: its main process and anything else.
	const children = MutableRef.make('')
	const main = MutableRef.make(41)
	const layer = Exposures.layer(directory).pipe(
		Layer.provide(
			Layer.mergeAll(
				Layer.succeed(
					HttpClient.HttpClient,
					HttpClient.make((request, url) =>
						pipe(
							MutableRef.get(sockets),
							Array.findFirst(
								entry => `${entry.port}` === url.port && !Array.contains(MutableRef.get(silent), entry.pid)
							),
							Option.map(() => {
								const custom = MutableRef.get(hosts)[url.port]
								return `{"gateway":"https://gateway.example.com",${Predicate.isUndefined(custom) ? '' : `"hostname":"${custom}",`}"name":"${NAMES[url.port] ?? ''}","version":"0.1.1"}`
							}),
							Option.orElse(() =>
								request.headers['origin'] === 'http://127.0.0.1:20219'
									? Option.liftPredicate(MutableRef.get(caddy).config, String.isNonEmpty)
									: Option.none()
							),
							Effect.fromOption,
							Effect.mapBoth({
								onFailure: () =>
									new HttpClientError.HttpClientError({
										reason: new HttpClientError.TransportError({
											// Something that holds the port and says nothing is not the same as nothing there.
											cause: {
												cause: {
													code: Array.some(MutableRef.get(sockets), entry => `${entry.port}` === url.port)
														? 'ECONNRESET'
														: 'ECONNREFUSED'
												}
											},
											request
										})
									}),
								onSuccess: body =>
									HttpClientResponse.fromWeb(request, HttpServerResponse.toWeb(HttpServerResponse.text(body)))
							})
						)
					)
				),
				Layer.succeed(
					ChildProcessSpawner.ChildProcessSpawner,
					ChildProcessSpawner.make(command =>
						Effect.sync(() => {
							const args = Predicate.isTagged(command, 'StandardCommand')
								? Array.filter(command.args, Predicate.isString)
								: []
							MutableRef.update(commands, Array.append(args))
							const reloads = Array.contains(args, 'reload')
							const lists = Array.contains(args, 'listening')
							const fails = (reloads && !MutableRef.get(caddy).well) || (lists && !MutableRef.get(readable))
							const code = ChildProcessSpawner.ExitCode(fails ? 1 : 0)
							const file = pipe(
								files,
								MutableHashMap.get(`${directory}/Caddyfile`),
								Option.getOrElse(Function.constant(''))
							)
							if (reloads && !fails) {
								MutableRef.set(caddy, {
									config: configOf(file),
									loads: Number.increment(MutableRef.get(caddy).loads),
									well: true
								})
							}
							const printed = lists
								? Array.map(MutableRef.get(sockets), Struct.get('line'))
								: [
										`MainPID=${MutableRef.get(main)}`,
										'Id=deslop-stash.service',
										'',
										'MainPID=42',
										'Id=deslop-opm.service'
									]
							const adapted = Array.contains(args, 'adapt') ? [configOf(file)] : printed
							return ChildProcessSpawner.makeHandle({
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
								stdout: pipe(adapted, Array.join('\n'), Stream.make, Stream.encodeText),
								unref: Effect.succeed(Effect.void)
							})
						})
					)
				),
				Layer.succeed(
					FileSystem.FileSystem,
					FileSystem.makeNoop({
						exists: file => Effect.succeed(MutableHashMap.has(files, file)),
						makeDirectory: () => Effect.void,
						readFileString: file =>
							Effect.sync(() => {
								if (String.endsWith(file, '/cgroup')) return `0::/deslop.slice/${UNITS[file] ?? 'other.scope'}\n`
								if (String.endsWith(file, 'stash.service/cgroup.procs')) {
									return `${MutableRef.get(main)}\n${MutableRef.get(children)}`
								}
								if (String.endsWith(file, 'opm.service/cgroup.procs')) return '42\n'
								return pipe(files, MutableHashMap.get(file), Option.getOrElse(Function.constant('')))
							}),
						rename: (from, to) =>
							Effect.sync(() => {
								MutableHashMap.set(files, to, Option.getOrThrow(MutableHashMap.get(files, from)))
							}),
						stream: file =>
							Stream.encodeText(
								Stream.make(
									'  sl  local_address rem_address\n',
									...Array.map(String.endsWith(file, 'tcp') ? MutableRef.get(sockets) : [], entry => `${entry.row}\n`),
									'   9: 0100007F:13F4 0100007F:9C40 01 0\n'
								)
							),
						writeFileString: (file, text) => Effect.sync(() => MutableHashMap.set(files, file, text))
					})
				),
				Layer.succeed(Origins, originsOn('example.com', 'deploy')),
				Layer.succeed(ToolPath, () => Effect.succeed('/fixture/caddy'))
			)
		),
		Layer.provide(layerDataStore(directory)),
		Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({HOME: directory})))
	)
	return {
		caddy,
		children,
		commands,
		hosts,
		main,
		readable,
		serves: (app: ExposeInput, host = `${app.name}.example.com`) =>
			String.includes(MutableRef.get(caddy).config, `"${host}"`),
		silent,
		sockets,
		start: Effect.map(Layer.build(layer), context => Context.get(context, Exposures))
	}
})

// The spans of this name that ended while `effect` ran, each as whether it passed.
const passesOf = Effect.fnUntraced(function* <A, E, R>(name: string, effect: Effect.Effect<A, E, R>) {
	const ended = MutableRef.make(Array.empty<boolean>())
	yield* Effect.withTracer(
		effect,
		Tracer.make({
			span(options) {
				const span = new Tracer.NativeSpan(options)
				const end = span.end.bind(span)
				span.end = (time, exit) => {
					if (options.name === name) MutableRef.update(ended, Array.append(Exit.isSuccess(exit)))
					end(time, exit)
				}
				return span
			}
		})
	)
	return MutableRef.get(ended)
})

// A change that Caddy refuses keeps asking for two seconds.
const settled = Effect.fnUntraced(function* <A, E>(change: Effect.Effect<A, E>) {
	const fiber = yield* Effect.forkChild(Effect.exit(change), {startImmediately: true})
	yield* TestClock.adjust('3 seconds')
	return yield* Fiber.join(fiber)
})

// Each item as its name and what it warns of.
function shown(exposures: Exposures['Service']) {
	return Effect.map(
		exposures.items,
		Array.map(item => `${item.name} ${Option.isSome(item.failure) ? 'warns' : 'quiet'}`)
	)
}

it.layer(NodeServices.layer)(test => {
	test.effect(
		'a removal Caddy refuses is repeated until the app is closed, by a Deploy that started since too',
		Effect.fnUntraced(function* () {
			const host = yield* machine()
			const first = yield* Effect.scoped(
				Effect.gen(function* () {
					const exposures = yield* host.start
					yield* settled(exposures.expose(STASH))
					assert.isTrue(host.serves(STASH))
					MutableRef.update(host.caddy, Struct.assign({well: false}))
					const removed = yield* settled(exposures.hide(STASH.name))
					assert.deepStrictEqual(yield* shown(exposures), ['stash warns'])
					return removed
				})
			)
			assert.isTrue(Exit.isFailure(first))
			const second = yield* host.start
			yield* TestClock.adjust('1 minute')
			assert.isTrue(host.serves(STASH))
			assert.deepStrictEqual(yield* shown(second), ['stash warns'])
			MutableRef.update(host.caddy, Struct.assign({well: true}))
			yield* TestClock.adjust('35 seconds')
			assert.isFalse(host.serves(STASH))
		}, Effect.scoped)
	)

	test.effect(
		'Caddy loads only what a publication or a removal changed, and an app that stops is told after a minute',
		Effect.fnUntraced(function* () {
			const host = yield* machine()
			const exposures = yield* host.start
			yield* settled(exposures.expose(STASH))
			yield* settled(exposures.expose(OPM))
			const loads = MutableRef.get(host.caddy).loads
			MutableRef.set(host.sockets, [held(OPM, 42)])
			yield* TestClock.adjust('45 seconds')
			assert.deepStrictEqual(yield* shown(exposures), ['opm quiet', 'stash quiet'])
			yield* TestClock.adjust('1 minute')
			assert.deepStrictEqual(yield* shown(exposures), ['opm quiet', 'stash warns'])
			assert.isTrue(host.serves(STASH))
			assert.strictEqual(MutableRef.get(host.caddy).loads, loads)
			// An older load that lands late leaves Caddy with something else than the last one gave it.
			MutableRef.update(host.caddy, Struct.assign({config: '[]'}))
			yield* TestClock.adjust('35 seconds')
			assert.deepStrictEqual([host.serves(STASH), MutableRef.get(host.caddy).loads], [true, Number.increment(loads)])
		}, Effect.scoped)
	)

	test.effect(
		'another program on the port closes that app alone until its service is back, also for a Deploy that starts and cannot read the ports',
		Effect.fnUntraced(function* () {
			const host = yield* machine()
			yield* Effect.scoped(
				Effect.gen(function* () {
					const exposures = yield* host.start
					yield* settled(exposures.expose(STASH))
					yield* settled(exposures.expose(OPM))
					MutableRef.set(host.sockets, [held(STASH, 66), held(OPM, 42)])
					yield* TestClock.adjust('35 seconds')
					assert.deepStrictEqual([host.serves(STASH), host.serves(OPM)], [false, true])
					assert.deepStrictEqual(yield* shown(exposures), ['opm quiet', 'stash warns'])
				})
			)
			MutableRef.set(host.readable, false)
			yield* host.start
			yield* TestClock.adjust('35 seconds')
			assert.deepStrictEqual([host.serves(STASH), host.serves(OPM)], [false, true])
			MutableRef.set(host.readable, true)
			// That program is gone, but nothing says the port is the app's again.
			MutableRef.set(host.sockets, [held(OPM, 42)])
			yield* TestClock.adjust('35 seconds')
			assert.isFalse(host.serves(STASH))
			MutableRef.set(host.sockets, [held(STASH, 41), held(OPM, 42)])
			yield* TestClock.adjust('35 seconds')
			assert.isTrue(host.serves(STASH))
		}, Effect.scoped)
	)

	test.effect(
		'an app that restarts for a release or hangs for a moment is never told, one that hangs on is, and its end is seen',
		Effect.fnUntraced(function* () {
			const host = yield* machine()
			const passes = yield* passesOf(
				'Exposures.lasting',
				Effect.scoped(
					Effect.gen(function* () {
						const exposures = yield* host.start
						yield* settled(exposures.expose(STASH))
						MutableRef.set(host.sockets, [held(OPM, 42)])
						yield* TestClock.adjust('30 seconds')
						// The release put another process behind the port.
						MutableRef.set(host.sockets, [held(STASH, 43), held(OPM, 42)])
						MutableRef.set(host.main, 43)
						yield* TestClock.adjust('2 minutes')
						assert.deepStrictEqual(yield* shown(exposures), ['stash quiet'])
						MutableRef.set(host.silent, [43])
						yield* TestClock.adjust('90 seconds')
						assert.deepStrictEqual(yield* shown(exposures), ['stash warns'])
						assert.isTrue(host.serves(STASH))
						MutableRef.set(host.silent, [])
						yield* TestClock.adjust('30 seconds')
						assert.deepStrictEqual(yield* shown(exposures), ['stash quiet'])
					})
				)
			)
			// One a round, and only the lasting silence fails it.
			assert.deepStrictEqual(Array.dedupeAdjacent(passes), [true, false, true])
			assert.isAtLeast(passes.length, 9)
		})
	)

	test.effect(
		'who holds the ports is asked again only when a socket, a main process or what runs beside it changed, or five minutes passed',
		Effect.fnUntraced(function* () {
			const host = yield* machine()
			yield* settled((yield* host.start).expose(STASH))
			yield* TestClock.adjust('30 seconds')
			// How often it is asked for in the next two rounds.
			const asks = Effect.gen(function* () {
				MutableRef.set(host.commands, [])
				yield* TestClock.adjust('1 minute')
				return Array.countBy(MutableRef.get(host.commands), Array.contains('listening'))
			})
			assert.strictEqual(yield* asks, 0)
			// The same port through a new socket.
			MutableRef.set(host.sockets, [held(STASH, 41, 77), held(OPM, 42)])
			assert.strictEqual(yield* asks, 1)
			// A second process of the service could take the socket over unseen.
			MutableRef.set(host.children, '44\n')
			assert.strictEqual(yield* asks, 2)
			MutableRef.set(host.children, '')
			assert.strictEqual(yield* asks, 0)
			// The very socket, handed to a process outside the service, shows once the answer is five minutes old.
			MutableRef.set(host.sockets, [held(STASH, 66, 77), held(OPM, 42)])
			yield* TestClock.adjust('6 minutes')
			assert.isFalse(host.serves(STASH))
			MutableRef.set(host.sockets, [held(STASH, 41, 77), held(OPM, 42)])
			yield* TestClock.adjust('1 minute')
			assert.isTrue(host.serves(STASH))
			// Another program takes the port and answers as the app does.
			MutableRef.set(host.sockets, [held(STASH, 66), held(OPM, 42)])
			assert.isAtLeast(yield* asks, 2)
			assert.isFalse(host.serves(STASH))
		}, Effect.scoped)
	)

	test.effect(
		'a name that is taken is refused, and one that was removed can be published again',
		Effect.fnUntraced(function* () {
			const host = yield* machine()
			const exposures = yield* host.start
			yield* settled(exposures.expose(STASH))
			assert.isTrue(Exit.isFailure(yield* settled(exposures.expose(STASH))))
			yield* settled(exposures.hide(STASH.name))
			assert.isFalse(host.serves(STASH))
			assert.isTrue(Exit.isFailure(yield* settled(exposures.hide(STASH.name))))
			yield* settled(exposures.expose(STASH))
			assert.isTrue(host.serves(STASH))
		}, Effect.scoped)
	)

	test.effect(
		'moving an app to its own domain closes the old site, publishes the new one under the same app name, and refuses a second app claiming it',
		Effect.fnUntraced(function* () {
			const host = yield* machine()
			const exposures = yield* host.start
			yield* settled(exposures.expose(STASH))
			assert.isTrue(host.serves(STASH))
			// Once the app states a domain of its own, Deploy closes the old address on its own.
			MutableRef.set(host.hosts, {'5108': 'own.it'})
			yield* TestClock.adjust('35 seconds')
			assert.isFalse(host.serves(STASH))
			assert.deepStrictEqual(yield* shown(exposures), ['stash warns'])
			// Removing and exposing again switches it cleanly to the new address.
			yield* settled(exposures.hide(STASH.name))
			const switched = yield* settled(exposures.expose(STASH))
			assert.deepStrictEqual(switched, Exit.succeed('https://own.it'))
			assert.isTrue(host.serves(STASH, 'own.it'))
			assert.isFalse(host.serves(STASH))
			assert.deepStrictEqual(yield* shown(exposures), ['stash quiet'])
			// Another app claiming the same hostname is refused.
			MutableRef.set(host.hosts, {'5104': 'own.it', '5108': 'own.it'})
			assert.isTrue(Exit.isFailure(yield* settled(exposures.expose(OPM))))
			assert.isFalse(host.serves(OPM))
		}, Effect.scoped)
	)
})
