import {assert, it} from '@effect/vitest'

import {
	Match,
	Number,
	Array,
	Boolean,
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
	Result,
	Schema,
	Sink,
	Stream,
	String,
	pipe
} from 'effect'

// oxlint-disable-next-line @deslop/coding-standards/test-boundaries -- A collector-only stand-in forbids actual requests.
import {HttpClient} from 'effect/http'
import {isStandardCommand} from 'effect/process/ChildProcess'
import {ChildProcessSpawner, ExitCode, ProcessId, make, makeHandle} from 'effect/process/ChildProcessSpawner'
import type {ExitStatus} from 'effect/process/ChildProcessSpawner'

import {requireAdmin} from '@deslop/runtime/server/auth'
import {UserId} from '@deslop/runtime/shared/auth'

import {AppId, UnitId} from './contract.ts'
import {Inventory} from './server.ts'

import {scratchControlRefusal} from '#machine/controls.ts'

const APP = 'deslop-example.service'
const HELPER = 'deslop-deploy-caddy.service'
const AUTH = 'deslop-auth.service'
const FOREIGN = 'foreign.service'
const JOB = 'fixture-job.service'

const LISTING = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown))(
	Array.map([APP, HELPER, AUTH, FOREIGN, JOB], unit => ({active: 'active', description: unit, sub: 'exited', unit}))
)
const MALFORMED_LISTING = String.replace(LISTING, '"sub":"exited"', '"sub":7')
const TIMERS = `[{"activates":"${JOB}","next":3000000},{"activates":48,"next":null},{"activates":"${JOB}","next":1000000},
	{"activates":"${JOB}","next":18446744073709551615},{"activates":"${AUTH}","next":null}]`

const Status = Data.taggedEnum<ExitStatus>()

const snapshot = {items: [], sources: [], time: DateTime.makeUnsafe(0)}
const admin = requireAdmin({admin: true, id: UserId.make('github:1'), name: 'admin'}, 'Admin required')
const host = Layer.mock(Inventory, {snapshot: Effect.succeed(snapshot)})

it.layer(Layer.provide(Inventory.scratchControls, host))(test => {
	test.effect(
		'scratch inventory reads the host but refuses app lifecycle and job commands',
		Effect.fnUntraced(function* () {
			const capability = yield* admin
			const inventory = yield* Inventory
			const app = {id: AppId.make('service:user:deslop-example.service')}
			const timer = UnitId.make('update.service')
			const denied = yield* Effect.result(scratchControlRefusal)
			assert.isTrue(Result.isFailure(denied))
			assert.deepStrictEqual(yield* inventory.snapshot, snapshot)
			assert.deepStrictEqual(yield* Effect.result(inventory.restart(app, capability)), denied)
			assert.deepStrictEqual(yield* Effect.result(inventory.stop(app, capability)), denied)
			assert.deepStrictEqual(yield* Effect.result(inventory.run({name: timer, scope: 'user'}, capability)), denied)
			assert.deepStrictEqual(yield* Effect.result(inventory.run({name: timer, scope: 'system'}, capability)), denied)
		})
	)
})

function appRequest(name: string) {
	return {id: AppId.make(`service:user:${name}`)}
}

const fixtureHost = Effect.fnUntraced(function* () {
	const commandLog = yield* Ref.make(Array.empty<readonly string[]>())
	const failed = yield* Ref.make(false)
	const malformed = yield* Ref.make(false)
	const closed = yield* Ref.make(0)
	const spawner = make(
		Effect.fnUntraced(function* (command) {
			if (!isStandardCommand(command)) return yield* Effect.die('Unexpected pipeline')
			const args = Array.filter(command.args, Predicate.isString)
			yield* Ref.update(commandLog, Array.append([command.command, ...args]))
			const following = Array.contains(args, '--follow')
			if (following) yield* Effect.addFinalizer(() => Ref.update(closed, Number.increment))
			const code = Boolean.match(yield* Ref.get(failed), {onFalse: Function.constant(0), onTrue: Function.constant(1)})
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
					return {
						code,
						stdout: Boolean.match(broken, {
							onFalse: Function.constant(LISTING),
							onTrue: Function.constant(MALFORMED_LISTING)
						})
					}
				}),
				Match.when(Array.contains('list-timers'), () => ({
					code: 0,
					stdout: Boolean.match(user, {onFalse: Function.constant('[]'), onTrue: Function.constant(TIMERS)})
				})),
				Match.when(Array.contains('show'), () => ({code, stdout: properties})),
				Match.when(Array.contains('status'), Function.constant({code: 0, stdout: '{}'})),
				Match.orElse(() => {
					if (command.command !== 'journalctl') return {code: 0, stdout: ''}
					return {
						code: 0,
						stdout: Boolean.match(following, {
							onFalse: Function.constant('same time, first cursor\n-- cursor: fixture-cursor\n'),
							onTrue: Function.constant('same time, newer cursor\n')
						})
					}
				})
			)
			const output = Stream.encodeText(Stream.make(reply.stdout))
			return makeHandle({
				all: Stream.empty,
				exitCode: Effect.succeed(ExitCode(reply.code)),
				exitStatus: Effect.succeed(Status.Exited({code: ExitCode(reply.code)})),
				getInputFd: Function.constant(Sink.drain),
				getOutputFd: Function.constant(Stream.empty),
				isRunning: Effect.succeed(following),
				kill: () => Effect.void,
				pid: ProcessId(42),
				stderr: Stream.empty,
				stdin: Sink.drain,
				stdout: Boolean.match(following, {
					onFalse: () => output,
					onTrue: () => Stream.concat(output, Stream.fromEffect(Effect.never))
				}),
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
						Layer.succeed(ChildProcessSpawner, spawner),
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
		const list = Effect.map(fixture.inventory.snapshot, value => Array.map(value.items, item => item.name))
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
				Option.flatMap(item => item.next)
			),
			Option.some(DateTime.makeUnsafe(1000))
		)
	}, Effect.scoped)
)

it.effect(
	'rejects protected Stop, the helper, an unowned app and a job from another manager before launch',
	Effect.fnUntraced(function* () {
		const fixture = yield* fixtureHost()
		const capability = yield* admin
		assert.isTrue(yield* Effect.isFailure(fixture.inventory.stop(appRequest(AUTH), capability)))
		assert.isTrue(yield* Effect.isFailure(fixture.inventory.stop(appRequest(HELPER), capability)))
		assert.isTrue(yield* Effect.isFailure(fixture.inventory.restart(appRequest(HELPER), capability)))
		assert.isTrue(yield* Effect.isFailure(fixture.inventory.restart(appRequest(FOREIGN), capability)))
		assert.isTrue(yield* Effect.isFailure(fixture.inventory.run({name: UnitId.make(AUTH), scope: 'user'}, capability)))
		assert.isTrue(yield* Effect.isFailure(fixture.inventory.run({name: UnitId.make(JOB), scope: 'system'}, capability)))
		yield* fixture.inventory.run({name: UnitId.make(JOB), scope: 'user'}, capability)
		yield* fixture.inventory.restart(appRequest(APP), capability)
		yield* fixture.inventory.stop(appRequest(APP), capability)
		assert.deepStrictEqual(
			Array.filter(yield* Ref.get(fixture.commandLog), command =>
				Array.some(command, arg => Array.contains(['restart', 'stop', 'start'], arg))
			),
			[
				['systemctl', '--user', 'start', '--no-block', '--', JOB],
				['systemctl', '--user', 'restart', '--no-block', '--', APP],
				['systemctl', '--user', 'stop', '--no-block', '--', APP]
			]
		)
	}, Effect.scoped)
)

it.effect(
	'follows exactly the selected journal from its cursor and stops at subscriber close',
	Effect.fnUntraced(function* () {
		const fixture = yield* fixtureHost()
		const capability = yield* admin
		assert.deepStrictEqual(
			yield* pipe(fixture.inventory.logs(appRequest(APP), capability), Stream.take(2), Stream.runCollect),
			['same time, first cursor', 'same time, first cursor\nsame time, newer cursor']
		)
		assert.strictEqual(yield* Ref.get(fixture.closed), 1)
		const calls = Array.filter(yield* Ref.get(fixture.commandLog), call => call[0] === 'journalctl')
		assert.lengthOf(calls, 2)
		assert.isTrue(Array.every(calls, call => Array.contains(call, `--user-unit=${APP}`)))
		assert.isTrue(Array.some(calls, call => Array.contains(call, '--after-cursor=fixture-cursor')))
		assert.isFalse(Array.some(calls, call => Array.some(call, String.includes(HELPER))))
	}, Effect.scoped)
)
