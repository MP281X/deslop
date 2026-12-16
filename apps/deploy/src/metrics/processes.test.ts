import {assert, it} from '@effect/vitest'

import {
	Array,
	DateTime,
	Effect,
	Fiber,
	HashMap,
	Number,
	Option,
	PubSub,
	Queue,
	Ref,
	Result,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {TestClock} from 'effect/testing'

import {ProcessSample, ProcessUsage, ProcessTotal} from './contract.ts'
import type {AppHistoryFrame} from './contract.ts'
import {makeAppHistories, processSlots} from './processes.ts'
import type {ProcessUpdate} from './processes.ts'
import {appHistoryFrames, packAppHistory, processTrackUsage} from './shared.ts'

import {
	AppId,
	AppRequest,
	EXECUTABLE_TRACK_PREFIX,
	INSTANCE_TRACK_PREFIX,
	Process,
	ProcessId,
	ProcessLabel,
	ProcessTrack
} from '#inventory/contract.ts'
import {DeployError} from '#machine/contract.ts'
import {processList} from '#processes/shared.ts'

const APP = AppId.make('service:user:deslop-deploy.service')

function row(time: number, memory: number) {
	return ProcessSample.make({
		app: APP,
		processes: [
			ProcessTrack.make({
				cpu: Option.none(),
				key: `${EXECUTABLE_TRACK_PREFIX}node`,
				label: ProcessLabel.make({detail: '', name: 'node'}),
				memory
			})
		],
		time: DateTime.makeUnsafe(time)
	})
}

it.effect(
	'shares one cold process range, then sends only committed changes and the actual expiry',
	Effect.fnUntraced(function* () {
		yield* TestClock.setTime(3_602_000)
		const changes = yield* PubSub.unbounded<ProcessUpdate>()
		const reads = yield* Ref.make(0)
		const seeded = row(4000, 4)
		const watch = yield* makeAppHistories(
			() => pipe(reads, Ref.update(Number.increment), Effect.as([seeded])),
			changes,
			() => Stream.empty
		)
		const first = yield* Queue.unbounded<AppHistoryFrame>()
		const second = yield* Queue.unbounded<AppHistoryFrame>()
		const stream = watch(AppRequest.make({id: APP}))
		const a = yield* stream.pipe(
			Stream.runForEach(value => Queue.offer(first, value)),
			Effect.forkChild
		)
		const reset = yield* Queue.take(first)
		assert.strictEqual(reset.revision, 0)
		assert.deepStrictEqual(reset.upsert[0]?.samples, [
			ProcessUsage.make({cpu: Option.none(), memory: 4, time: seeded.time})
		])
		const b = yield* stream.pipe(
			Stream.runForEach(value => Queue.offer(second, value)),
			Effect.forkChild
		)
		assert.deepStrictEqual(yield* Queue.take(second), reset)

		yield* TestClock.adjust('1 second')
		assert.strictEqual(yield* Queue.size(first), 0)
		assert.strictEqual(yield* Queue.size(second), 0)
		assert.strictEqual(yield* Ref.get(reads), 1)

		const sample = row(3_603_000, 6)
		yield* PubSub.publish(changes, {error: Option.none(), rows: [sample]})
		const update = yield* Queue.take(first)
		assert.deepStrictEqual(yield* Queue.take(second), update)
		assert.deepStrictEqual(update.upsert[0]?.samples, [
			ProcessUsage.make({cpu: Option.none(), memory: 6, time: sample.time})
		])
		assert.strictEqual(update.revision, 1)
		yield* TestClock.adjust('1 second')
		const expired = yield* Queue.take(second)
		assert.deepStrictEqual(expired.remove, [4000])
		assert.isEmpty(expired.upsert)
		assert.strictEqual(expired.revision, 2)
		assert.strictEqual(yield* Ref.get(reads), 1)

		yield* Fiber.interrupt(a)
		yield* Fiber.interrupt(b)
		assert.strictEqual(Option.getOrThrow(yield* Stream.runHead(stream)).revision, 0)
		assert.strictEqual(yield* Ref.get(reads), 2)
	}, Effect.scoped)
)

it.effect(
	'keeps restart events independent from a process history failure',
	Effect.fnUntraced(function* () {
		yield* TestClock.setTime(4000)
		const changes = yield* PubSub.unbounded<ProcessUpdate>()

		const frame = yield* (yield* makeAppHistories(
			() => Effect.fail(DeployError.make({message: 'Samples offline'})),
			changes,
			() => Stream.succeed(Result.succeed([DateTime.makeUnsafe(3000)]))
		))(AppRequest.make({id: APP})).pipe(
			Stream.filter(
				value => Option.isSome(value.status.processError) && Array.isReadonlyArrayNonEmpty(value.status.restarts)
			),
			Stream.runHead
		)
		assert.deepStrictEqual(Option.getOrThrow(frame).status, {
			processError: Option.some('Samples offline'),
			restartError: Option.none(),
			restartPending: false,
			restarts: [DateTime.makeUnsafe(3000)],
			time: DateTime.makeUnsafe(4000)
		})
	}, Effect.scoped)
)

it('weights partial hours within the chart slot and excludes missing CPU deltas, gaps and future readings', () => {
	const now = DateTime.makeUnsafe('2026-12-16T13:00:00Z')
	const end = DateTime.makeUnsafe('2026-12-11T12:00:00Z')
	const total = {cpu: 12, detail: '', memory: 300, name: 'node', readings: 3, time: end, unread: 1}
	const totals = Array.map(
		[
			{...total, cpu: 8, memory: 100, readings: 1, time: DateTime.subtract(end, {hours: 2}), unread: 0},
			total,
			{...total, cpu: 6, memory: 40, name: 'helper', readings: 0, unread: 0},
			{...total, time: DateTime.add(end, {milliseconds: 1}), unread: 3},
			{...total, time: DateTime.subtract(now, {days: 10})},
			{...total, time: DateTime.add(now, {seconds: 1})}
		],
		value => ProcessTotal.make(value)
	)
	const slots = processSlots(HashMap.empty(), totals, now)
	const key = DateTime.toEpochMillis(end) / 14_400_000
	assert.strictEqual(HashMap.size(slots), 2)
	const first = Option.getOrThrow(HashMap.get(slots, key))
	assert.deepStrictEqual(
		Array.map(first, track => [track.label.name, track.cpu, track.memory]),
		[
			['node', Option.some(20 / 3), 100],
			['helper', Option.some(1.5), 10]
		]
	)
	assert.deepStrictEqual(Option.getOrThrow(HashMap.get(slots, Number.increment(key)))[0]?.cpu, Option.none())
	const changed = processSlots(slots, [...totals, ProcessTotal.make({...total, time: now})], now)
	assert.strictEqual(Option.getOrThrow(HashMap.get(changed, key)), first)
})

function worker(instance: string, pid: number, cpu: Option.Option<number>) {
	return Process.make({
		cpu,
		instance: Option.some(instance),
		label: ProcessLabel.make({detail: '', name: 'node'}),
		memory: 10,
		name: 'node',
		parent: ProcessId.make(1),
		pid: ProcessId.make(pid)
	})
}

it.effect(
	'keeps single-sample jobs and reused process IDs distinct alongside older executable totals',
	Effect.fnUntraced(function* () {
		yield* TestClock.setTime(10_000)
		const first = worker('abcdef', 25, Option.some(4))
		const brief = worker('bcdefa', 26, Option.none())
		const reused = worker('cdefab', 26, Option.some(2))
		function sample(time: number, rows: readonly Process[]) {
			return ProcessSample.make({app: APP, processes: processTrackUsage(rows), time: DateTime.makeUnsafe(time)})
		}
		const stored = [row(1000, 5), sample(2000, [first, brief]), sample(3000, [first, reused])]
		const changes = yield* PubSub.unbounded<ProcessUpdate>()
		const watch = yield* makeAppHistories(
			() => Effect.succeed(stored),
			changes,
			() => Stream.empty
		)
		const hour = Option.getOrThrow(yield* Stream.runHead(appHistoryFrames(watch(AppRequest.make({id: APP})))))
		assert.deepStrictEqual(
			Array.map(hour.processes, track => Array.map(track.samples, Struct.get('cpu'))),
			[[Option.none()], [Option.some(4), Option.some(4)], [Option.none()], [Option.some(2)]]
		)
		assert.lengthOf(Array.dedupe(Array.map(hour.processes, Struct.get('key'))), 4)
		assert.isTrue(Array.every(hour.processes, track => String.isEmpty(track.label.detail)))
	}, Effect.scoped)
)

it.effect(
	'retains the recorded parent when a child outlives it and its PID is reused',
	Effect.fnUntraced(function* () {
		const parent = worker('a', 25, Option.some(2))
		const child = Process.make(Struct.assign(worker('b', 26, Option.some(3)), {parent: parent.pid}))
		const reparented = worker('b', 26, Option.some(5))
		const unrelated = worker('c', 25, Option.some(1))
		const status = {
			processError: Option.none<string>(),
			restartError: Option.none<string>(),
			restartPending: false,
			restarts: [],
			time: DateTime.makeUnsafe(3000)
		}
		function frame(revision: number, ...rows: readonly Process[]) {
			return packAppHistory({
				remove: [],
				revision,
				status,
				upsert: [[1000 * Number.increment(revision), processTrackUsage(rows)]]
			})
		}
		const hour = Option.getOrThrow(
			yield* Stream.runLast(appHistoryFrames(Stream.make(frame(0, parent, child), frame(1, unrelated, reparented))))
		)
		assert.deepStrictEqual(
			Array.map(processList(hour.processes), entry => [entry.title, entry.depth, entry.row.samples.length]),
			[
				['Node.js 1', 0, 1],
				['Node.js', 1, 2],
				['Node.js 2', 0, 1]
			]
		)
	})
)

it('keeps older instance readings ungrouped and discards their display hashes', () => {
	const legacy = ProcessTrack.make({
		cpu: Option.some(2),
		key: `${INSTANCE_TRACK_PREFIX}abcdef`,
		label: ProcessLabel.make({detail: '· abcdef', name: 'node'}),
		memory: 10
	})
	const frame = packAppHistory({
		remove: [],
		revision: 0,
		status: {
			processError: Option.none(),
			restartError: Option.none(),
			restartPending: false,
			restarts: [],
			time: DateTime.makeUnsafe(2000)
		},
		upsert: [[1000, [legacy, ...processTrackUsage([worker('another', 17, Option.some(3))])]]]
	})
	assert.isTrue(
		Array.every(frame.upsert, track => Option.isNone(track.parentKey) && String.isEmpty(track.label.detail))
	)
	assert.deepStrictEqual(
		Array.map(processList(frame.upsert), entry => [entry.title, entry.depth]),
		[
			['Node.js 1', 0],
			['Node.js 2', 0]
		]
	)
})
