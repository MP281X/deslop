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
	Number,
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

import {ChildProcess, ChildProcessSpawner} from 'effect/process'
import {TestClock} from 'effect/testing'

import {Docker} from './docker.ts'
import {Inventory} from './server.ts'

const APP = 'deslop-example.service'
const HELPER = 'deslop-deploy-caddy.service'
const OPM = 'deslop-opm.service'
const JOB = 'fixture-job.service'

// What systemd says of the user's services.
const SERVICES = pipe(
	[APP, HELPER, OPM, 'foreign.service', JOB],
	Array.map(
		name =>
			`Id=${name}\nLoadState=loaded\nSlice=deslop.slice\nTriggeredBy=\nType=simple\nActiveState=active\nSubState=${name === APP ? 'running' : 'exited'}`
	),
	Array.join('\n\n')
)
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
	const journal = yield* Ref.make({failed: false, starts: Array.empty<string>()})
	const spawner = ChildProcessSpawner.make(
		Effect.fnUntraced(function* (command) {
			if (!ChildProcess.isStandardCommand(command)) return yield* Effect.die('Unexpected pipeline')
			const args = Array.filter(command.args, Predicate.isString)
			yield* Ref.update(asked, Array.append(Array.join([command.command, ...args], ' ')))
			const told = yield* Ref.get(journal)
			// How many entries came before the one the cursor names.
			const before = pipe(
				args,
				Array.findFirst(String.startsWith('--after-cursor=')),
				Option.flatMap(flag => Number.parse(String.replace(flag, '--after-cursor=', ''))),
				Option.getOrElse(Function.constant(0))
			)
			const code = (yield* Ref.get(failed)) ? 1 : 0
			const broken = yield* Ref.get(malformed)
			const user = Array.contains(args, '--user')
			const reply = pipe(
				Match.value(args),
				Match.when(Array.contains('list-units'), Function.constant({code: 0, stdout: '[]'})),
				Match.when(Array.contains('list-timers'), () => ({code: 0, stdout: user ? TIMERS : '[]'})),
				Match.when(Array.contains('show'), () => ({
					code,
					// The first that is not running loses its state.
					stdout: broken ? String.replace(SERVICES, 'SubState=exited', '') : SERVICES
				})),
				// The entries after the one the cursor names, which is how many came before.
				Match.when(Array.contains('--show-cursor'), () => ({
					code: told.failed ? 1 : 0,
					stdout: `${pipe(told.starts, Array.drop(before), Array.takeRight(Array.contains(args, '--lines=1') ? 1 : 6000), Array.join('\n'))}\n-- cursor: ${told.starts.length}\n`
				})),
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
					Layer.effect(Inventory, Inventory.make),
					Layer.mergeAll(
						Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, spawner),
						Layer.succeed(FileSystem.FileSystem, FileSystem.makeNoop({})),
						Layer.succeed(Docker, {containers: Effect.succeed([]), run: Function.constant(Effect.never)})
					)
				)
			),
			Inventory
		),
		journal,
		malformed
	}
})

it.effect(
	'retains the failing source without treating its last rows as fresh authority',
	Effect.fnUntraced(function* () {
		const fixture = yield* fixtureHost()
		const list = Effect.map(fixture.inventory.snapshot, value => Array.map(value.items, Struct.get('name')))
		const rescan = Effect.andThen(TestClock.adjust('6 seconds'), Effect.asVoid(fixture.inventory.snapshot))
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
	'reads the journal on from where it stopped, one command each time, and loses nothing to a read that failed',
	Effect.fnUntraced(function* () {
		const minute = 60_000
		yield* TestClock.setTime(120 * minute)
		const fixture = yield* fixtureHost()
		const read = Effect.gen(function* () {
			yield* Ref.set(fixture.asked, [])
			// The alerts and the wall may ask at the same time.
			const [starts] = yield* Effect.all(
				[
					Effect.flatMap(DateTime.now, fixture.inventory.starts),
					Effect.flatMap(DateTime.now, fixture.inventory.starts)
				],
				{concurrency: 'unbounded'}
			)
			return {
				commands: (yield* Ref.get(fixture.asked)).length,
				restarts: Array.flatMap(starts, app => Array.map(app.at, DateTime.toEpochMillis))
			}
		})
		const starts = [startEntry(100), startEntry(110)]
		yield* Ref.set(fixture.journal, {failed: false, starts})
		// At first each app is asked alone, and an entry read more than once is one start.
		assert.deepStrictEqual((yield* read).restarts, [110 * minute])
		assert.deepStrictEqual(yield* read, {commands: 2, restarts: [110 * minute]})
		assert.deepStrictEqual(yield* read, {commands: 2, restarts: [110 * minute]})
		yield* Ref.set(fixture.journal, {failed: true, starts: [...starts, startEntry(115)]})
		assert.isTrue(yield* Effect.isFailure(read))
		yield* Ref.set(fixture.journal, {failed: false, starts: [...starts, startEntry(115)]})
		assert.deepStrictEqual((yield* read).restarts, [110 * minute, 115 * minute])
		// The oldest leaves the hour, and stays the run before the next.
		yield* TestClock.adjust('52 minutes')
		assert.deepStrictEqual((yield* read).restarts, [115 * minute])
	}, Effect.scoped)
)
