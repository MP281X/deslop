import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Effect, FileSystem, Option, Record, Schema, String, Struct} from 'effect'

import {Digest} from 'effect/crypto'

import {AppId, InventoryItem, ItemId, Process, Snapshot, UnitId} from './contract.ts'
import {processReadings, processes, units} from './sources.ts'

import {attachProcesses} from '#processes/shared.ts'

const PREVIOUS = {
	records: [
		{
			cgroup: 'fixture',
			owner: AppId.make('service:user:fixture.service'),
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
	'keeps the units it can read beside one it cannot, and rejects an unreadable listing',
	Effect.fnUntraced(function* () {
		const partial = yield* units(
			(_name, args) =>
				Effect.succeed(
					Array.contains(args, 'list-units')
						? '[{"unit":"kept.service","active":"active","sub":"running","description":"Kept"},{"unit":"open.service","active":"active","sub":7,"description":"Open"}]'
						: '[]'
				),
			'system'
		)
		assert.deepStrictEqual([Array.map(partial.rows, Struct.get('name')), partial.unreadable], [['kept.service'], 1])
		assert.strictEqual((yield* Effect.flip(units(() => Effect.succeed('not a listing'), 'system')))._tag, 'SchemaError')
	})
)

function readProcesses(contents: Readonly<Record<string, string>>) {
	return Effect.provideService(
		processes(() => Option.some(AppId.make('service:user:fixture.service'))),
		FileSystem.FileSystem,
		FileSystem.makeNoop({
			readDirectory: () => Effect.succeed(['42', '87', 'sys']),
			readFileString: path => Effect.succeed(Option.getOrThrow(Record.get(contents, path))),
			readLink: () => Effect.succeed('/usr/bin/node')
		})
	)
}

it.layer(Digest.layerWebCrypto)(test => {
	test.effect(
		'reads process counters after a comm with spaces and parentheses, skipping an incomplete process',
		Effect.fnUntraced(function* () {
			const files: Readonly<Record<string, string>> = {
				'/proc/42/cgroup': 'owned',
				'/proc/42/cmdline': '/usr/bin/node\0--model=INLINE_MARKER\0--target\0FLAG_MARKER\0POSITION_MARKER\0',
				'/proc/42/stat': '42 (name ) with spaces) S 0 0 0 0 0 0 0 0 0 0 11 12 0 0 0 0 0 0 19',
				'/proc/42/status': 'Name:\tTITLE_MARKER\nPid:\t42\nPPid:\t1\nRssAnon:\t9 kB',
				'/proc/87/cgroup': 'owned',
				'/proc/87/cmdline': '',
				'/proc/87/stat': '87 (broken) S',
				'/proc/87/status': 'Name:\tbroken\nPid:\t87',
				'/proc/stat': 'cpu 1 2 3 4 5 6 7 8 9 10',
				'/proc/sys/kernel/random/boot_id': 'boot'
			}
			const read = yield* readProcesses(files)
			assert.strictEqual(Duration.toMillis(read.total), 360)
			const identity = read.records[0]?.process.instance
			assert.isDefined(identity)
			assert.isTrue(Option.isSome(identity))
			assert.deepStrictEqual((yield* readProcesses(files)).records[0]?.process.instance, identity)
			const reuse = yield* readProcesses({
				...files,
				'/proc/42/stat': '42 (new) S 0 0 0 0 0 0 0 0 0 0 11 12 0 0 0 0 0 0 20'
			})
			const reboot = yield* readProcesses({...files, '/proc/sys/kernel/random/boot_id': 'next'})
			assert.notDeepEqual(reuse.records[0]?.process.instance, identity)
			assert.notDeepEqual(reboot.records[0]?.process.instance, identity)
			assert.deepStrictEqual(
				Array.map(read.records, record => ({
					memory: record.process.memory,
					pid: record.process.pid,
					start: Duration.toMillis(record.start),
					ticks: Duration.toMillis(record.ticks)
				})),
				[{memory: 9216, pid: 42, start: 190, ticks: 230}]
			)
			const items = attachProcesses(
				[
					InventoryItem.make({
						detail: '',
						id: ItemId.make('user:fixture.service'),
						kind: 'service',
						name: UnitId.make('fixture.service'),
						scope: Option.some('user'),
						state: 'running',
						url: Option.none()
					})
				],
				read.records
			)
			const wire = yield* Schema.encodeEffect(Schema.fromJsonString(Snapshot))(
				Snapshot.make({items, sources: [], time: read.time})
			)
			assert.strictEqual(Array.fromIterable(String.matchAll(wire, /"(?:pid|parent)":/gu)).length, 0)
			assert.include(wire, '"label":{"detail":"","name":"node"}')
			assert.strictEqual(Array.fromIterable(String.matchAll(wire, /_MARKER/gu)).length, 0)
		})
	)
})
