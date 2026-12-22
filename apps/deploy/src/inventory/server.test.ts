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

const fixtureHost = Effect.fnUntraced(function* () {
	const failed = yield* Ref.make(false)
	const malformed = yield* Ref.make(false)
	const spawner = ChildProcessSpawner.make(
		Effect.fnUntraced(function* (command) {
			if (!ChildProcess.isStandardCommand(command)) return yield* Effect.die('Unexpected pipeline')
			const args = Array.filter(command.args, Predicate.isString)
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
		malformed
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
