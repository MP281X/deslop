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

const Status = Data.taggedEnum<ChildProcessSpawner.ExitStatus>()

// What systemd writes when a run of the app starts or stops, each run its own.
function startEntry(
	minute: number,
	unit = APP,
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

function flagSeconds(args: readonly string[], prefix: string) {
	return pipe(
		args,
		Array.findFirst(String.startsWith(prefix)),
		Option.flatMap(flag => Number.parse(String.replace(flag, prefix, '')))
	)
}

function withinWindow(line: string, since: Option.Option<number>, until: Option.Option<number>) {
	const at = pipe(
		String.match(line, /"__REALTIME_TIMESTAMP":"(?<us>\d+)"/u),
		Option.flatMap(match => Number.parse(match.groups?.['us'] ?? '')),
		Option.map(us => us / 1_000_000),
		Option.getOrElse(Function.constant(0))
	)
	return (
		Option.match(since, {onNone: Function.constTrue, onSome: bound => at >= bound}) &&
		Option.match(until, {onNone: Function.constTrue, onSome: bound => at <= bound})
	)
}

function journalReply(
	args: readonly string[],
	told: {readonly failed: boolean; readonly starts: readonly string[]},
	before: number
) {
	if (Array.contains(args, '--lines=0')) {
		return {code: told.failed ? 1 : 0, stdout: `-- cursor: ${told.starts.length}\n`}
	}
	const since = flagSeconds(args, '--since=@')
	const until = flagSeconds(args, '--until=@')
	const unit = pipe(args, Array.filter(String.startsWith('USER_UNIT=')), units =>
		units.length === 1 ? Option.some(String.replace(units[0] ?? '', 'USER_UNIT=', '')) : Option.none()
	)
	const matching = pipe(
		told.starts,
		Array.drop(before),
		Array.filter(
			line =>
				withinWindow(line, since, until) &&
				Option.match(unit, {onNone: Function.constTrue, onSome: name => String.includes(line, `"USER_UNIT":"${name}"`)})
		)
	)
	return {code: told.failed ? 1 : 0, stdout: `${Array.join(matching, '\n')}\n-- cursor: ${told.starts.length}\n`}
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
				// The entries after the one the cursor names, or within the requested time window.
				Match.when(Array.contains('--show-cursor'), () => journalReply(args, told, before)),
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
						Layer.mock(Exposures, {items: Effect.succeed([])}),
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
		const starts = [startEntry(10, OPM, 'quiet-run'), startEntry(40), startEntry(110)]
		yield* Ref.set(fixture.journal, {failed: false, starts})
		// Cold read takes cursor with --lines=0, reads the hour with --since and pre-hour context for every app; warm reads use --after-cursor without --boot.
		assert.deepStrictEqual((yield* read).restarts, [110 * minute])
		const cold = yield* Ref.get(fixture.asked)
		assert.isTrue(Array.some(cold, String.includes('--lines=0')))
		assert.isTrue(Array.some(cold, String.includes('--since=@')))
		assert.isTrue(Array.some(cold, line => String.includes(line, '--until=@') && String.includes(line, OPM)))
		assert.deepStrictEqual(yield* read, {commands: 2, restarts: [110 * minute]})
		const warm = yield* Ref.get(fixture.asked)
		assert.isTrue(
			Array.every(
				warm,
				line =>
					String.includes(line, '--after-cursor=') &&
					String.includes(line, '--lines=+6000') &&
					!String.includes(line, '--boot')
			)
		)
		assert.deepStrictEqual(yield* read, {commands: 2, restarts: [110 * minute]})
		yield* Ref.set(fixture.journal, {failed: true, starts: [...starts, startEntry(115)]})
		assert.isTrue(yield* Effect.isFailure(read))
		yield* Ref.set(fixture.journal, {
			failed: false,
			starts: [...starts, startEntry(115), startEntry(118, OPM, 'quiet-run', '9d1aaa27d60140bd96365438aad20286')]
		})
		assert.deepStrictEqual((yield* read).restarts, [110 * minute, 115 * minute])
		// An app that was quiet at Deploy's first read still knows when its earlier run began when it stops later.
		const opmStop = pipe(
			yield* Effect.flatMap(DateTime.now, fixture.inventory.starts),
			Array.findFirst(app => app.app === 'opm'),
			Option.flatMap(app => Array.head(app.stops)),
			Option.flatMap(Struct.get('ran'))
		)
		assert.deepStrictEqual(opmStop, Option.some(Duration.minutes(108)))
		// The oldest in the hour leaves it, and stays the run before the next.
		yield* TestClock.adjust('52 minutes')
		assert.deepStrictEqual((yield* read).restarts, [115 * minute])
	}, Effect.scoped)
)
