import {assert, it} from '@effect/vitest'

import {Array, Boolean, DateTime, Duration, Effect, FileSystem, Function, Option, Record, Schema, pipe} from 'effect'

import {AppId, Process} from './contract.ts'
import {processReadings, processes, units} from './sources.ts'

const PREVIOUS = {
	records: [
		{
			owner: Option.none<AppId>(),
			process: Schema.decodeSync(Process)({
				label: {detail: '', name: 'node'},
				memory: 1024,
				name: 'node',
				parent: 1,
				pid: 42
			}),
			start: Duration.millis(100),
			ticks: Duration.millis(10)
		}
	],
	time: DateTime.makeUnsafe(0),
	total: Duration.millis(800)
}

const CURRENT = {
	...PREVIOUS,
	records: Array.map(PREVIOUS.records, record => ({...record, ticks: Duration.millis(60)})),
	time: DateTime.makeUnsafe(10_000),
	total: Duration.millis(1000)
}

it('measures CPU deltas only across readings of the same live process', () => {
	const baseline = Option.some(processReadings(PREVIOUS, Option.none()))
	assert.deepStrictEqual(processReadings(CURRENT, baseline).readings[0]?.process.cpu, Option.some(25))
	assert.deepStrictEqual(processReadings(CURRENT, Option.none()).readings[0]?.process.cpu, Option.none())
	assert.deepStrictEqual(
		processReadings({...CURRENT, time: DateTime.makeUnsafe(91_000)}, baseline).readings[0]?.process.cpu,
		Option.none()
	)
	assert.deepStrictEqual(
		processReadings({...CURRENT, total: Duration.millis(100)}, baseline).readings[0]?.process.cpu,
		Option.none()
	)
	assert.deepStrictEqual(
		processReadings(
			{...CURRENT, records: Array.map(CURRENT.records, record => ({...record, start: Duration.millis(101)}))},
			baseline
		).readings[0]?.process.cpu,
		Option.none()
	)
})

it.effect(
	'skips malformed systemd rows but fails a non-listing source',
	Effect.fnUntraced(function* () {
		const rows = yield* units(
			(_name, args) =>
				pipe(
					Array.contains(args, 'list-units'),
					Boolean.match({
						onFalse: Function.constant('[]'),
						onTrue: Function.constant(
							'[{"unit":"kept.service","active":"active","sub":"running","description":"Kept"},{"unit":0}]'
						)
					}),
					Effect.succeed
				),
			true
		)
		assert.deepStrictEqual(
			Array.map(rows, row => row.id),
			['system:kept.service']
		)
		assert.strictEqual((yield* Effect.flip(units(() => Effect.succeed('not a listing'), true)))._tag, 'SchemaError')
	})
)

it.effect(
	'reads process counters after a comm with spaces and parentheses, skipping an incomplete process',
	Effect.fnUntraced(function* () {
		const files: Readonly<Record<string, string>> = {
			'/proc/42/cgroup': 'owned',
			'/proc/42/cmdline': '',
			'/proc/42/stat': '42 (name ) with spaces) S 0 0 0 0 0 0 0 0 0 0 11 12 0 0 0 0 0 0 19',
			'/proc/42/status': 'Name:\tproc\nPid:\t42\nPPid:\t1\nVmRSS:\t9 kB',
			'/proc/87/cgroup': 'owned',
			'/proc/87/cmdline': '',
			'/proc/87/stat': '87 (broken) S',
			'/proc/87/status': 'Name:\tbroken\nPid:\t87',
			'/proc/stat': 'cpu 1 2 3 4 5 6 7 8 9 10'
		}
		const read = yield* Effect.provideService(
			processes(cgroup => Option.liftPredicate(AppId.make('service:user:fixture.service'), () => cgroup === 'owned')),
			FileSystem.FileSystem,
			FileSystem.makeNoop({
				readDirectory: () => Effect.succeed(['42', '87', 'sys']),
				readFileString: path => Effect.succeed(Option.getOrThrow(Record.get(files, path)))
			})
		)
		assert.strictEqual(Duration.toMillis(read.total), 360)
		assert.deepStrictEqual(
			Array.map(read.records, record => ({
				memory: record.process.memory,
				pid: record.process.pid,
				start: Duration.toMillis(record.start),
				ticks: Duration.toMillis(record.ticks)
			})),
			[{memory: 9216, pid: 42, start: 190, ticks: 230}]
		)
	})
)
