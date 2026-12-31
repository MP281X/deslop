import {assert, it} from '@effect/vitest'

import {
	Match,
	Array,
	Context,
	Data,
	DateTime,
	Duration,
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
	SubscriptionRef,
	pipe
} from 'effect'

import {ChildProcess, ChildProcessSpawner} from 'effect/process'
import {TestClock} from 'effect/testing'

import {Docker} from './docker.ts'
import {Inventory} from './server.ts'

import {Exposures} from '#exposures/server.ts'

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

const Written = Schema.fromJsonString(
	Schema.Struct({__REALTIME_TIMESTAMP: Schema.FiniteFromString, USER_UNIT: Schema.String})
)

const Status = Data.taggedEnum<ChildProcessSpawner.ExitStatus>()

// What systemd writes when a run of the app starts or stops, each run its own.
function startEntry(
	minute: number,
	unit = 'deslop-deploy.service',
	invocation = `${minute}`,
	messageId = '39f53479d3a045ac8e11786248231fbf'
) {
	return Schema.encodeSync(Schema.fromJsonString(Schema.Unknown))({
		__REALTIME_TIMESTAMP: `${minute * 60_000_000}`,
		_BOOT_ID: 'boot',
		MESSAGE_ID: messageId,
		USER_INVOCATION_ID: invocation,
		USER_UNIT: unit
	})
}

type Journal = {readonly failed: boolean; readonly lines: readonly string[]}

// What `journalctl` prints of these lines, each written a minute and more into the clock.
function journalReply(args: readonly string[], journal: Journal) {
	const [minimum, maximum] = Array.map(['--since=@', '--until=@'], flag =>
		pipe(
			args,
			Array.findFirst(String.startsWith(flag)),
			Option.map(String.replace(flag, '')),
			Option.flatMap(Number.parse)
		)
	)
	const units = Array.filter(args, String.startsWith('USER_UNIT='))
	const lines = Array.filter(journal.lines, line => {
		const entry = Schema.decodeSync(Written)(line)
		return (
			Number.between(entry.__REALTIME_TIMESTAMP / 1_000_000, {
				maximum: Option.getOrElse(maximum ?? Option.none(), Function.constant(Infinity)),
				minimum: Option.getOrElse(minimum ?? Option.none(), Function.constant(0))
			}) &&
			(Array.isArrayEmpty(units) || Array.contains(units, `USER_UNIT=${entry.USER_UNIT}`))
		)
	})
	return Array.join(Array.contains(args, '--show-cursor') ? [`-- cursor: ${journal.lines.length}`] : lines, '\n')
}

const fixtureHost = Effect.fnUntraced(function* (first: Journal) {
	const failed = yield* Ref.make(false)
	const malformed = yield* Ref.make(false)
	const asked = yield* Ref.make(Array.empty<string>())
	const journal = yield* SubscriptionRef.make(first)
	const spawner = ChildProcessSpawner.make(
		Effect.fnUntraced(function* (command) {
			if (!ChildProcess.isStandardCommand(command)) return yield* Effect.die('Unexpected pipeline')
			const args = Array.filter(command.args, Predicate.isString)
			yield* Ref.update(asked, Array.append(Array.join([command.command, ...args], ' ')))
			const written = yield* SubscriptionRef.get(journal)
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
				Match.when(
					() => command.command === 'journalctl',
					() => ({code: written.failed ? 1 : 0, stdout: journalReply(args, written)})
				),
				Match.when(Array.contains('status'), Function.constant({code: 0, stdout: '{}'})),
				Match.orElse(Function.constant({code: 0, stdout: ''}))
			)
			// A follower prints what comes after its cursor, one line at a time, until the journal fails.
			const followed = pipe(
				SubscriptionRef.changes(journal),
				Stream.takeUntil(Struct.get('failed')),
				Stream.mapAccum(
					() => written.lines.length,
					(seen, now) => [now.lines.length, [Array.join([...Array.drop(now.lines, seen), ''], '\n')]]
				)
			)
			const output = Stream.encodeText(Array.contains(args, '--follow') ? followed : Stream.make(reply.stdout))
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
						Layer.mock(Exposures, {items: Effect.succeed([])}),
						Layer.succeed(Docker, {
							containers: Effect.succeed([]),
							heard: Effect.succeedNone,
							run: Function.constant(Effect.never)
						})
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
		// Nobody hears of a change, so every look asks again.
		const fixture = yield* fixtureHost({failed: true, lines: []})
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
		assert.isTrue(Array.some((yield* fixture.inventory.snapshot).errors, String.startsWith('User services: ')))
		yield* Ref.set(fixture.malformed, false)
		yield* rescan
		yield* Ref.set(fixture.failed, true)
		yield* rescan
		assert.deepStrictEqual(yield* list, before)
		assert.isTrue(Array.some((yield* fixture.inventory.snapshot).errors, String.startsWith('User services: ')))
		yield* Ref.set(fixture.failed, false)
		yield* rescan
		assert.deepStrictEqual(yield* list, before)
		assert.deepStrictEqual((yield* fixture.inventory.snapshot).errors, [])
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
	'follows the journal instead of asking again, says when it cannot, and loses nothing meanwhile',
	Effect.fnUntraced(function* () {
		const minute = 60_000
		yield* TestClock.setTime(120 * minute)
		const fixture = yield* fixtureHost({
			failed: false,
			lines: [startEntry(10, OPM, 'quiet-run'), startEntry(40), startEntry(110)]
		})
		const write = Effect.fnUntraced(function* (line: string) {
			yield* SubscriptionRef.update(fixture.journal, before => ({...before, lines: [...before.lines, line]}))
			yield* TestClock.adjust('1 millis')
		})
		const starts = Effect.flatMap(DateTime.now, fixture.inventory.starts)
		const restarts = Effect.map(
			starts,
			Array.flatMap(app => Array.map(app.at, DateTime.toEpochMillis))
		)
		// How often the user's services are asked for in the next look.
		const asks = Effect.gen(function* () {
			yield* TestClock.adjust('5 seconds')
			yield* Ref.set(fixture.asked, [])
			yield* fixture.inventory.snapshot
			return Array.countBy(yield* Ref.get(fixture.asked), String.includes('--user list-timers'))
		})
		assert.deepStrictEqual(yield* restarts, [110 * minute])
		assert.deepStrictEqual([yield* asks, yield* asks, yield* asks], [1, 0, 0])
		// Agents come and go in scopes, which are no service.
		yield* write(startEntry(119, 'run-1.scope'))
		assert.strictEqual(yield* asks, 0)
		yield* write(startEntry(115))
		assert.deepStrictEqual([yield* asks, yield* asks], [1, 0])
		assert.deepStrictEqual(yield* restarts, [110 * minute, 115 * minute])
		// An app that was quiet at Deploy's first read still knows when its earlier run began when it stops later.
		yield* write(startEntry(118, OPM, 'quiet-run', '9d1aaa27d60140bd96365438aad20286'))
		assert.deepStrictEqual(
			pipe(
				yield* starts,
				Array.findFirst(app => app.app === 'opm'),
				Option.flatMap(app => Array.head(app.stops)),
				Option.flatMap(Struct.get('ran'))
			),
			Option.some(Duration.minutes(108))
		)
		yield* SubscriptionRef.update(fixture.journal, Struct.assign({failed: true}))
		yield* write(startEntry(117))
		assert.isTrue(yield* Effect.isFailure(starts))
		assert.deepStrictEqual([yield* asks, yield* asks], [1, 1])
		yield* SubscriptionRef.update(fixture.journal, Struct.assign({failed: false}))
		yield* TestClock.adjust('30 seconds')
		assert.deepStrictEqual(yield* restarts, [110 * minute, 115 * minute, 117 * minute])
		assert.deepStrictEqual([yield* asks, yield* asks], [1, 0])
		// The oldest in the hour leaves it, and stays the run before the next.
		yield* TestClock.adjust('52 minutes')
		assert.deepStrictEqual(yield* restarts, [115 * minute, 117 * minute])
	}, Effect.scoped)
)
