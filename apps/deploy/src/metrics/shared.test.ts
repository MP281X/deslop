import {assert, it} from '@effect/vitest'

import {
	Array,
	DateTime,
	Duration,
	Effect,
	Function,
	HashMap,
	HashSet,
	Option,
	Record,
	Schema,
	Stream,
	pipe
} from 'effect'

import type {HistoryPoint} from './contract.ts'
import {AppHistoryFrame, AppSample, MachineHistoryFrame, ProcessPeak, Sample} from './contract.ts'
import {
	appHistoryFrames,
	historyFrames,
	listedPoints,
	packAppHistory,
	packMachineHistory,
	machineHistoryFrames,
	processTrackUsage,
	roundedPercent
} from './shared.ts'

import {AppId, Process, ProcessId, ProcessLabel} from '#inventory/contract.ts'
import {DeployError} from '#machine/contract.ts'

it('counts flat role totals from the original rows, not their subtrees', () => {
	const tracks = processTrackUsage([
		Process.make({
			cpu: Option.some(3),
			label: ProcessLabel.make({detail: '', name: 'A'}),
			memory: 3,
			name: 'A',
			parent: ProcessId.make(0),
			pid: ProcessId.make(1)
		}),
		Process.make({
			cpu: Option.some(2),
			label: ProcessLabel.make({detail: '', name: 'B'}),
			memory: 2,
			name: 'B',
			parent: ProcessId.make(1),
			pid: ProcessId.make(2)
		}),
		Process.make({
			cpu: Option.none(),
			label: ProcessLabel.make({detail: '', name: 'A'}),
			memory: 1,
			name: 'A',
			parent: ProcessId.make(2),
			pid: ProcessId.make(3)
		})
	])
	assert.deepStrictEqual(
		Array.map(tracks, track => [track.label.name, track.memory, track.cpu]),
		[
			['A', 4, Option.none()],
			['B', 2, Option.some(2)]
		]
	)
	assert.strictEqual(roundedPercent(0.014), 0.014)
})

it.effect(
	'keeps independent subscribers consecutive and rejects a missed delta before rebuilding',
	Effect.fnUntraced(function* () {
		const status = {
			processError: Option.none(),
			restartError: Option.none(),
			restartPending: false,
			restarts: [],
			time: DateTime.makeUnsafe(0)
		}
		const snapshot = {rows: HashMap.empty<number, string>(), status}
		assert.deepStrictEqual(
			yield* Stream.runCollect(historyFrames(Stream.make(snapshot, snapshot), {sameStatus: Function.constTrue})),
			[{remove: [], revision: 0, status, upsert: []}]
		)
		const gap = yield* pipe(
			Stream.succeed(AppHistoryFrame.make({remove: [], revision: 2, status, upsert: []})),
			appHistoryFrames,
			Stream.runHead,
			Effect.flip
		)
		assert.instanceOf(gap, DeployError)
	})
)

it.effect(
	'brings a process back from the wire under its own key and parent',
	Effect.fnUntraced(function* () {
		const peak = ProcessPeak.make({
			cpu: Option.some(12.3456),
			key: 'executable:instance:b',
			label: ProcessLabel.make({detail: '', name: 'git'}),
			memory: 2048,
			parentKey: Option.some('executable:instance:a'),
			time: DateTime.makeUnsafe(90_000)
		})
		const Wire = Schema.fromJsonString(AppHistoryFrame)
		const sent = yield* Schema.encodeEffect(Wire)(
			packAppHistory({
				remove: [],
				revision: 0,
				status: {
					processError: Option.none(),
					restartError: Option.none(),
					restartPending: false,
					restarts: [],
					time: DateTime.makeUnsafe(90_000)
				},
				upsert: [[1, [peak]]]
			})
		)
		const hour = Option.getOrThrow(
			yield* pipe(Stream.fromEffect(Schema.decodeEffect(Wire)(sent)), appHistoryFrames, Stream.runHead)
		)
		assert.deepStrictEqual(
			Array.map(hour.processes, track => [track.key, track.parentKey, track.samples[0]?.cpu, track.samples[0]?.memory]),
			[['executable:instance:b', peak.parentKey, Option.some(12.346), 2048]]
		)
	})
)

it.effect(
	'sends a listed app its readings and gaps, never a passing unit, and starts over when the list changes',
	Effect.fnUntraced(function* () {
		const [web, build] = [AppId.make('service:user:web.service'), AppId.make('service:system:build-1.service')]
		const second = Duration.seconds(1)
		function sample(minute: number, apps: readonly AppId[]) {
			const time = DateTime.makeUnsafe(minute * 60_000)
			return Sample.make({
				appStorage: Option.none(),
				apps: Option.some(
					Array.map(apps, id =>
						AppSample.make({cpu: Option.some(5), cpuCoverage: Option.some(second), id, memory: 1024})
					)
				),
				appsCoverage: second,
				cpu: Option.some(20),
				cpuCoverage: second,
				memoryCoverage: Duration.zero,
				memoryTotal: 4096,
				memoryUsed: 0,
				since: time,
				step: second,
				storageCoverage: Duration.zero,
				storageUsed: Option.none(),
				time
			})
		}
		const status = {disks: [], error: Option.none<string>(), stale: false, time: DateTime.makeUnsafe(0)}
		const snapshot = {rows: HashMap.make([1, sample(1, [web, build])], [2, sample(2, [build])]), status}
		const empty = {listed: HashSet.empty<AppId>(), points: new WeakMap<Sample, HistoryPoint>()}
		const [held, first] = listedPoints(empty, snapshot, HashSet.make(web))
		const [, again] = listedPoints(held, snapshot, HashSet.make(web))
		const [, both] = listedPoints(held, snapshot, HashSet.make(web, build))
		const frames = yield* pipe(
			historyFrames(Stream.make(first, again, both), {sameStatus: Function.constTrue}),
			Stream.map(packMachineHistory),
			Stream.runCollect
		)
		assert.deepStrictEqual(
			Array.map(frames, frame => [frame.apps.length, frame.upsert.length]),
			[
				[1, 2],
				[2, 2]
			]
		)
		const Wire = Schema.fromJsonString(MachineHistoryFrame)
		const read = yield* pipe(
			Stream.fromIterable(frames),
			Stream.mapEffect(frame => Effect.flatMap(Schema.encodeEffect(Wire)(frame), Schema.decodeEffect(Wire))),
			machineHistoryFrames,
			Stream.runCollect
		)
		assert.deepStrictEqual(
			Array.map(read, history => Array.map(history.points, point => Record.keys(point.apps).length)),
			[
				[1, 0],
				[2, 1]
			]
		)
		// Memory that was never read is absent, not zero.
		assert.deepStrictEqual(read[0]?.points[0]?.memory, Option.none())
	})
)
