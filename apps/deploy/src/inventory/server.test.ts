import {assert, it} from '@effect/vitest'

import {
	Match,
	Number,
	Array,
	Context,
	Data,
	DateTime,
	Effect,
	FileSystem,
	Fiber,
	Function,
	Layer,
	Option,
	Predicate,
	Ref,
	Result,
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

import {requireAdmin} from '@deslop/runtime/server/auth'
import {User, UserId} from '@deslop/runtime/shared/auth'

import {AppId, AppRequest, LogFrame, Snapshot} from './contract.ts'
import {Inventory, watchInventory} from './server.ts'

import {scratchControlRefusal} from '#machine/controls.ts'

const APP = 'deslop-example.service'
const HELPER = 'deslop-deploy-caddy.service'
const AUTH = 'deslop-auth.service'
const FOREIGN = 'foreign.service'
const JOB = 'fixture-job.service'

const LISTING = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown))(
	Array.map([APP, HELPER, AUTH, FOREIGN, JOB], unit => ({
		active: 'active',
		description: unit,
		sub: unit === APP ? 'running' : 'exited',
		unit
	}))
)
const MALFORMED_LISTING = String.replace(LISTING, '"sub":"exited"', '"sub":7')
const TIMERS = `[{"activates":"${JOB}","next":3000000},{"activates":48,"next":null},{"activates":"${JOB}","next":1000000},
	{"activates":"${JOB}","next":18446744073709551615},{"activates":"${AUTH}","next":null}]`

const Status = Data.taggedEnum<ChildProcessSpawner.ExitStatus>()

const snapshot = Snapshot.make({items: [], sources: [], time: DateTime.makeUnsafe(0)})
const admin = requireAdmin(User.make({admin: true, id: UserId.make('github:1'), name: 'admin'}), 'Admin required')
const host = Layer.mock(Inventory, {snapshot: Effect.succeed(snapshot)})

it.layer(Layer.provide(Inventory.scratchControls, host))(test => {
	test.effect(
		'scratch inventory reads the host but refuses Restart',
		Effect.fnUntraced(function* () {
			const capability = yield* admin
			const inventory = yield* Inventory
			const app = AppRequest.make({id: AppId.make('service:user:deslop-example.service')})
			const denied = yield* Effect.result(scratchControlRefusal)
			assert.isTrue(Result.isFailure(denied))
			assert.deepStrictEqual(yield* inventory.snapshot, snapshot)
			assert.deepStrictEqual(yield* Effect.result(inventory.restart(app, capability)), denied)
		})
	)
})

function appRequest(name: string) {
	return AppRequest.make({id: AppId.make(`service:user:${name}`)})
}

const fixtureHost = Effect.fnUntraced(function* () {
	const commandLog = yield* Ref.make(Array.empty<readonly string[]>())
	const failed = yield* Ref.make(false)
	const malformed = yield* Ref.make(false)
	const closed = yield* Ref.make(0)
	const spawner = ChildProcessSpawner.make(
		Effect.fnUntraced(function* (command) {
			if (!ChildProcess.isStandardCommand(command)) return yield* Effect.die('Unexpected pipeline')
			const args = Array.filter(command.args, Predicate.isString)
			yield* Ref.update(commandLog, Array.append([command.command, ...args]))
			const following = Array.contains(args, '--follow')
			if (following) yield* Effect.addFinalizer(() => Ref.update(closed, Number.increment))
			const code = (yield* Ref.get(failed)) ? 1 : 0
			const broken = yield* Ref.get(malformed)
			const user = Array.contains(args, '--user')
			const properties = pipe(
				args,
				Array.filter(name => Array.contains([APP, HELPER, AUTH], name)),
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
				Match.orElse(() => {
					if (command.command !== 'journalctl') return {code: 0, stdout: ''}
					return {
						code: 0,
						stdout: following ? 'same time, newer cursor\n' : 'same time, first cursor\n-- cursor: fixture-cursor\n'
					}
				})
			)
			const output = Stream.encodeText(Stream.make(reply.stdout))
			return ChildProcessSpawner.makeHandle({
				all: Stream.empty,
				exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(reply.code)),
				exitStatus: Effect.succeed(Status.Exited({code: ChildProcessSpawner.ExitCode(reply.code)})),
				getInputFd: Function.constant(Sink.drain),
				getOutputFd: Function.constant(Stream.empty),
				isRunning: Effect.succeed(following),
				kill: () => Effect.void,
				pid: ChildProcessSpawner.ProcessId(42),
				stderr: Stream.empty,
				stdin: Sink.drain,
				stdout: following ? Stream.concat(output, Stream.fromEffect(Effect.never)) : output,
				unref: Effect.succeed(Effect.void)
			})
		})
	)

	return {
		closed,
		commandLog,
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
		const before = yield* list
		yield* Ref.set(fixture.malformed, true)
		yield* fixture.inventory.refresh
		assert.deepStrictEqual(yield* list, before)
		assert.isTrue(
			Array.some(
				(yield* fixture.inventory.snapshot).sources,
				source => source.name === 'User services' && Option.isSome(source.error)
			)
		)
		yield* Ref.set(fixture.malformed, false)
		yield* Ref.set(fixture.failed, true)
		yield* fixture.inventory.refresh
		assert.deepStrictEqual(yield* list, before)
		assert.isTrue(
			Array.some(
				(yield* fixture.inventory.snapshot).sources,
				value => value.name === 'User services' && Option.isSome(value.error)
			)
		)
		assert.isTrue(yield* Effect.isFailure(fixture.inventory.restart(appRequest(APP), yield* admin)))
		yield* Ref.set(fixture.failed, false)
		yield* fixture.inventory.refresh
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
	'restarts only an owned app, never the helper or an unowned app',
	Effect.fnUntraced(function* () {
		const fixture = yield* fixtureHost()
		const capability = yield* admin
		assert.isTrue(yield* Effect.isFailure(fixture.inventory.restart(appRequest(HELPER), capability)))
		assert.isTrue(yield* Effect.isFailure(fixture.inventory.restart(appRequest(FOREIGN), capability)))
		const restart = fixture.inventory.restart(appRequest(APP), capability)
		yield* Effect.all([restart, restart], {concurrency: 'unbounded'})
		assert.deepStrictEqual(
			Array.filter(yield* Ref.get(fixture.commandLog), command => Array.contains(command, 'restart')),
			[['systemctl', '--user', 'restart', '--', APP]]
		)
		yield* Ref.set(fixture.malformed, true)
		assert.isTrue(yield* Effect.isFailure(restart))
	}, Effect.scoped)
)

it.effect(
	'follows exactly the selected journal from its cursor and stops at subscriber close',
	Effect.fnUntraced(function* () {
		const fixture = yield* fixtureHost()
		const capability = yield* admin
		const frames = yield* fixture.inventory
			.logs(appRequest(APP), capability)
			.pipe(Stream.take(2), Stream.runCollect, Effect.forkChild)
		yield* TestClock.adjust('150 millis')
		assert.deepStrictEqual(yield* Fiber.join(frames), [
			LogFrame.make({lines: ['same time, first cursor'], revision: 0}),
			LogFrame.make({lines: ['same time, newer cursor'], revision: 1})
		])
		assert.strictEqual(yield* Ref.get(fixture.closed), 1)
		const calls = Array.filter(yield* Ref.get(fixture.commandLog), call => call[0] === 'journalctl')
		assert.lengthOf(calls, 2)
		assert.isTrue(Array.every(calls, call => Array.contains(call, `--user-unit=${APP}`)))
		assert.isTrue(Array.some(calls, call => Array.contains(call, '--after-cursor=fixture-cursor')))
		assert.isFalse(Array.some(calls, call => Array.some(call, String.includes(HELPER))))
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
