import {NodeServices} from '@effect/platform-node'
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
	MutableRef,
	Number,
	Option,
	Predicate,
	Record,
	Sink,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {HttpClient, HttpClientResponse, HttpServerResponse} from 'effect/http'
import {ChildProcessSpawner} from 'effect/process'
import {TestClock} from 'effect/testing'

import {ToolPath} from '@deslop/runtime/server/process'
import {layerDataStore} from '@deslop/runtime/server/store'

import {ExposeInput} from './contract.ts'
import {Exposures} from './server.ts'

import {ExposureName} from '#inventory/contract.ts'

const NAMES: Record<string, string> = {'5104': 'opm', '5108': 'stash'}

const Status = Data.taggedEnum<ChildProcessSpawner.ExitStatus>()

const STASH = ExposeInput.make({name: ExposureName.make('stash'), port: 5108})
const OPM = ExposeInput.make({name: ExposureName.make('opm'), port: 5104})

// The line `ss` prints when this process holds this port.
function held(app: ExposeInput, pid: number) {
	return `tcp LISTEN 0 511 127.0.0.1:${app.port} 0.0.0.0:* users:(("node",pid=${pid},fd=1))`
}

// A machine whose services run Stash as process 41 and OPM as 42, and the Deploy on it, which `start` starts again on the same data. Its files are in memory, so the test's clock alone moves it.
const machine = Effect.fnUntraced(function* () {
	const directory = yield* Effect.flatMap(FileSystem.FileSystem, fs => fs.makeTempDirectoryScoped())
	const files = MutableHashMap.empty<string, string>()
	const caddy = MutableRef.make({loads: 0, sites: '', well: true})
	const sockets = MutableRef.make([held(STASH, 41), held(OPM, 42)])
	const readable = MutableRef.make(true)
	const layer = Exposures.layer(directory).pipe(
		Layer.provide(
			Layer.mergeAll(
				Layer.succeed(
					HttpClient.HttpClient,
					HttpClient.make((request, url) =>
						Effect.succeed(
							HttpClientResponse.fromWeb(
								request,
								pipe(
									Record.get(NAMES, url.port),
									Option.filter(() => String.includes(Array.join(MutableRef.get(sockets), ' '), `:${url.port} `)),
									Option.match({
										onNone: () => HttpServerResponse.empty({status: 503}),
										onSome: name =>
											HttpServerResponse.jsonUnsafe({gateway: 'https://gateway.example.com', name, version: '0.1.1'})
									}),
									HttpServerResponse.toWeb
								)
							)
						)
					)
				),
				Layer.succeed(
					ChildProcessSpawner.ChildProcessSpawner,
					ChildProcessSpawner.make(command =>
						Effect.sync(() => {
							const args = Predicate.isTagged(command, 'StandardCommand') ? command.args : []
							const reloads = Array.contains(args, 'reload')
							const lists = Array.contains(args, '-lntupe')
							const fails = (reloads && !MutableRef.get(caddy).well) || (lists && !MutableRef.get(readable))
							const code = ChildProcessSpawner.ExitCode(fails ? 1 : 0)
							if (reloads && !fails) {
								MutableRef.set(caddy, {
									loads: Number.increment(MutableRef.get(caddy).loads),
									sites: pipe(
										files,
										MutableHashMap.get(`${directory}/Caddyfile`),
										Option.getOrElse(Function.constant(''))
									),
									well: true
								})
							}
							const printed = lists
								? MutableRef.get(sockets)
								: ['MainPID=41', 'Id=deslop-stash.service', '', 'MainPID=42', 'Id=deslop-opm.service']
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
								stdout: pipe(printed, Array.join('\n'), Stream.make, Stream.encodeText),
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
							Effect.succeed(pipe(files, MutableHashMap.get(file), Option.getOrElse(Function.constant('')))),
						rename: (from, to) =>
							Effect.sync(() => {
								MutableHashMap.set(files, to, Option.getOrThrow(MutableHashMap.get(files, from)))
							}),
						writeFileString: (file, text) => Effect.sync(() => MutableHashMap.set(files, file, text))
					})
				),
				Layer.succeed(ToolPath, () => Effect.succeed('/fixture/caddy'))
			)
		),
		Layer.provide(layerDataStore(directory)),
		Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({HOME: directory})))
	)
	return {
		caddy,
		readable,
		serves: (app: ExposeInput) => String.includes(MutableRef.get(caddy).sites, `${app.name}.example.com {`),
		sockets,
		start: Effect.map(Layer.build(layer), context => Context.get(context, Exposures))
	}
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
			yield* host.start
			yield* TestClock.adjust('1 minute')
			assert.isTrue(host.serves(STASH))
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
					yield* TestClock.adjust('31 seconds')
					assert.deepStrictEqual([host.serves(STASH), host.serves(OPM)], [false, true])
					assert.deepStrictEqual(yield* shown(exposures), ['opm quiet', 'stash warns'])
				})
			)
			MutableRef.set(host.readable, false)
			yield* host.start
			yield* TestClock.adjust('31 seconds')
			assert.deepStrictEqual([host.serves(STASH), host.serves(OPM)], [false, true])
			MutableRef.set(host.readable, true)
			MutableRef.set(host.sockets, [held(STASH, 41), held(OPM, 42)])
			yield* TestClock.adjust('31 seconds')
			assert.isTrue(host.serves(STASH))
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
})
