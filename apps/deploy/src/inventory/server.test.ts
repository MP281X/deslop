import {assert, it} from '@effect/vitest'

import {
	Match,
	Array,
	Context,
	Data,
	DateTime,
	Effect,
	FileSystem,
	Function,
	Layer,
	Option,
	Predicate,
	Ref,
	Schema,
	Sink,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {HttpClient} from 'effect/http'
import {ChildProcess, ChildProcessSpawner} from 'effect/process'
import {TestClock} from 'effect/testing'

import {Inventory, watchInventory} from './server.ts'

const APP = 'deslop-example.service'
const HELPER = 'deslop-deploy-caddy.service'
const OPM = 'deslop-opm.service'
const JOB = 'fixture-job.service'

const LISTING = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown))(
	Array.map([APP, HELPER, OPM, 'foreign.service', JOB], unit => ({
		active: 'active',
		description: unit,
		sub: unit === APP ? 'running' : 'exited',
		unit
	}))
)
const MALFORMED_LISTING = String.replace(LISTING, '"sub":"exited"', '"sub":7')
const TIMERS = `[{"activates":"${JOB}","next":3000000},{"activates":48,"next":null},{"activates":"${JOB}","next":1000000},
	{"activates":"${JOB}","next":18446744073709551615},{"activates":"${OPM}","next":null}]`

const Status = Data.taggedEnum<ChildProcessSpawner.ExitStatus>()

// What systemd writes when a run of the app starts, each run its own.
function startEntry(minute: number) {
	return Schema.encodeSync(Schema.fromJsonString(Schema.Unknown))({
		__REALTIME_TIMESTAMP: `${minute * 60_000_000}`,
		_BOOT_ID: 'boot',
		MESSAGE_ID: '39f53479d3a045ac8e11786248231fbf',
		USER_INVOCATION_ID: `${minute}`,
		USER_UNIT: APP
	})
}

const fixtureHost = Effect.fnUntraced(function* () {
	const failed = yield* Ref.make(false)
	const malformed = yield* Ref.make(false)
	const asked = yield* Ref.make(Array.empty<string>())
	const journal = yield* Ref.make({cursor: '', failed: false, starts: Array.empty<string>()})
	const sockets = yield* Ref.make('')
	const spawner = ChildProcessSpawner.make(
		Effect.fnUntraced(function* (command) {
			if (!ChildProcess.isStandardCommand(command)) return yield* Effect.die('Unexpected pipeline')
			const args = Array.filter(command.args, Predicate.isString)
			yield* Ref.update(asked, Array.append(Array.join([command.command, ...args], ' ')))
			const told = yield* Ref.get(journal)
			const listening = yield* Ref.get(sockets)
			const code = (yield* Ref.get(failed)) ? 1 : 0
			const broken = yield* Ref.get(malformed)
			const user = Array.contains(args, '--user')
			const properties = pipe(
				args,
				Array.filter(name => Array.contains([APP, HELPER, OPM], name)),
				Array.map(name => `Id=${name}\nLoadState=loaded\nSlice=deslop.slice\nTriggeredBy=\nType=simple`),
				Array.join('\n\n')
			)
			const reply = pipe(
				Match.value(args),
				Match.when(Array.contains('list-units'), () => {
					if (!user) return {code: 0, stdout: '[]'}
					return {code, stdout: broken ? MALFORMED_LISTING : LISTING}
				}),
				Match.when(Array.contains('list-timers'), () => ({code: 0, stdout: user ? TIMERS : '[]'})),
				Match.when(Array.contains('show'), () => ({code, stdout: properties})),
				Match.when(Array.contains('--show-cursor'), () => ({
					code: 0,
					stdout: `${String.repeat(`${APP}\n`, told.starts.length)}-- cursor: ${told.cursor}`
				})),
				// The entries before the hour, of which there are none, then those within it.
				Match.when(Array.contains('--lines=12'), Function.constant({code: 0, stdout: ''})),
				Match.when(Array.contains('--output=json'), () => ({
					code: told.failed ? 1 : 0,
					stdout: Array.join(told.starts, '\n')
				})),
				Match.when(Array.contains('-lntup'), () => ({code: 0, stdout: listening})),
				Match.when(Array.contains('status'), Function.constant({code: 0, stdout: '{}'})),
				Match.orElse(Function.constant({code: 0, stdout: ''}))
			)
			const output = Stream.encodeText(Stream.make(reply.stdout))
			return ChildProcessSpawner.makeHandle({
				all: Stream.empty,
				exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(reply.code)),
				exitStatus: Effect.succeed(Status.Exited({code: ChildProcessSpawner.ExitCode(reply.code)})),
				getInputFd: Function.constant(Sink.drain),
				getOutputFd: Function.constant(Stream.empty),
				isRunning: Effect.succeed(false),
				kill: () => Effect.void,
				pid: ChildProcessSpawner.ProcessId(42),
				stderr: Stream.empty,
				stdin: Sink.drain,
				stdout: output,
				unref: Effect.succeed(Effect.void)
			})
		})
	)

	return {
		asked,
		failed,
		inventory: Context.get(
			yield* Layer.build(
				Layer.provide(
					Inventory.layer,
					Layer.mergeAll(
						Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, spawner),
						Layer.succeed(
							HttpClient.HttpClient,
							HttpClient.make(() => Effect.die('No socket probes expected'))
						),
						Layer.succeed(
							FileSystem.FileSystem,
							FileSystem.makeNoop({
								readDirectory: () => Effect.succeed([]),
								readFileString: () => Effect.succeed('cpu 1 2 3 4 5 6 7 8')
							})
						)
					)
				)
			),
			Inventory
		),
		journal,
		malformed,
		sockets
	}
})

it.effect(
	'retains the failing source without treating its last rows as fresh authority',
	Effect.fnUntraced(function* () {
		const fixture = yield* fixtureHost()
		const list = Effect.map(fixture.inventory.snapshot, value => Array.map(value.items, Struct.get('name')))
		const rescan = Effect.andThen(TestClock.adjust('6 seconds'), fixture.inventory.ensureFresh)
		const before = yield* list
		yield* Ref.set(fixture.malformed, true)
		yield* rescan
		// Only the damaged row goes missing, and its source says so.
		assert.deepStrictEqual(
			yield* list,
			Array.filter(before, name => name !== HELPER)
		)
		assert.isTrue(
			Array.some(
				(yield* fixture.inventory.snapshot).sources,
				source => source.name === 'User services' && Option.isSome(source.error)
			)
		)
		yield* Ref.set(fixture.malformed, false)
		yield* rescan
		yield* Ref.set(fixture.failed, true)
		yield* rescan
		assert.deepStrictEqual(yield* list, before)
		assert.isTrue(
			Array.some(
				(yield* fixture.inventory.snapshot).sources,
				value => value.name === 'User services' && Option.isSome(value.error)
			)
		)
		yield* Ref.set(fixture.failed, false)
		yield* rescan
		assert.deepStrictEqual(yield* list, before)
		assert.isTrue(Array.every((yield* fixture.inventory.snapshot).sources, source => Option.isNone(source.error)))
		assert.deepStrictEqual(
			pipe(
				(yield* fixture.inventory.snapshot).items,
				Array.findFirst(item => item.name === JOB),
				Option.flatMap(Struct.get('next'))
			),
			Option.some(DateTime.makeUnsafe(1000))
		)
	}, Effect.scoped)
)

it.effect(
	'a first viewer after an idle spell waits for a new snapshot and sees failed sources',
	Effect.fnUntraced(function* () {
		const fixture = yield* fixtureHost()
		const watch = yield* watchInventory(Effect.succeed, fixture.inventory, Stream.empty)
		const first = Option.getOrThrow(yield* Stream.runHead(watch))
		yield* TestClock.adjust('1 minute')
		yield* Ref.set(fixture.failed, true)
		const next = Option.getOrThrow(yield* Stream.runHead(watch))
		assert.isTrue(DateTime.isGreaterThan(next.time, first.time))
		assert.isTrue(Array.some(next.sources, source => source.name === 'User services' && Option.isSome(source.error)))
	}, Effect.scoped)
)

it.effect(
	'reads the hour’s restarts again only once an entry comes or leaves, and never keeps a read that failed',
	Effect.fnUntraced(function* () {
		const minute = 60_000
		yield* TestClock.setTime(120 * minute)
		const fixture = yield* fixtureHost()
		const read = Effect.gen(function* () {
			yield* Ref.set(fixture.asked, [])
			const starts = yield* Effect.flatMap(DateTime.now, fixture.inventory.starts)
			return {
				commands: (yield* Ref.get(fixture.asked)).length,
				restarts: Array.flatMap(starts, app => Array.map(app.at, DateTime.toEpochMillis))
			}
		})
		assert.deepStrictEqual((yield* read).restarts, [])
		yield* Ref.set(fixture.journal, {cursor: 'a', failed: false, starts: [startEntry(100), startEntry(110)]})
		assert.deepStrictEqual(yield* read, {commands: 3, restarts: [110 * minute]})
		yield* TestClock.adjust('30 seconds')
		assert.deepStrictEqual(yield* read, {commands: 1, restarts: [110 * minute]})
		// One more start, whose first read fails.
		const starts = [startEntry(100), startEntry(110), startEntry(115)]
		yield* Ref.set(fixture.journal, {cursor: 'b', failed: true, starts})
		assert.isTrue(yield* Effect.isFailure(read))
		yield* Ref.set(fixture.journal, {cursor: 'b', failed: false, starts})
		assert.deepStrictEqual(yield* read, {commands: 3, restarts: [110 * minute, 115 * minute]})
	}, Effect.scoped)
)

it.effect(
	'reads only the listeners on the ports asked about, and fails on a line that may be one of them',
	Effect.fnUntraced(function* () {
		const fixture = yield* fixtureHost()
		const line = 'tcp LISTEN 0 511 127.0.0.1:5101 0.0.0.0:*'
		yield* Ref.set(fixture.sockets, `${line}\n${String.replace(line, '5101', '5102')}`)
		const found = yield* fixture.inventory.portOwnership([5102])
		assert.deepStrictEqual(
			Array.map(found.listeners, socket => socket.item.port),
			[Option.some(5102)]
		)
		yield* Ref.set(fixture.sockets, `${line}\ntcp LISTEN`)
		assert.isTrue(yield* Effect.isFailure(fixture.inventory.portOwnership([5101])))
	}, Effect.scoped)
)
