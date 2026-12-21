import {assert, it} from '@effect/vitest'

import {
	Array,
	DateTime,
	Effect,
	Fiber,
	Number,
	Option,
	PubSub,
	Queue,
	Ref,
	Result,
	Stream,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {TestClock} from 'effect/testing'

import {ProcessMinute, ProcessPeak} from './contract.ts'
import type {AppHistoryFrame} from './contract.ts'
import {joinReading, keyedMinutes, makeAppHistories} from './processes.ts'
import type {ProcessUpdate} from './processes.ts'
import {appHistoryFrames, minuteOf, packAppHistory} from './shared.ts'

import {AppId, AppRequest, EXECUTABLE_TRACK_PREFIX, Process, ProcessId, ProcessLabel} from '#inventory/contract.ts'
import {DeployError} from '#machine/contract.ts'
import {processList} from '#processes/shared.ts'

const APP = AppId.make('service:user:deslop-deploy.service')

function row(time: number, memory: number) {
	const at = DateTime.makeUnsafe(time)
	return ProcessMinute.make({
		app: APP,
		minute: minuteOf(at),
		processes: [
			ProcessPeak.make({
				cpu: Option.none(),
				key: `${EXECUTABLE_TRACK_PREFIX}node`,
				label: ProcessLabel.make({detail: '', name: 'node'}),
				memory,
				time: at
			})
		]
	})
}

it.effect(
	'shares one cold process range, then sends only a risen peak and the actual expiry',
	Effect.fnUntraced(function* () {
		yield* TestClock.setTime(3_602_000)
		const changes = yield* PubSub.unbounded<ProcessUpdate>()
		const reads = yield* Ref.make(0)
		const seeded = row(62_000, 4)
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
		assert.deepStrictEqual(Array.map(reset.upsert, Struct.get('samples')), [
			[{cpu: Option.none(), memory: 4, time: DateTime.makeUnsafe(62_000)}]
		])
		const b = yield* stream.pipe(
			Stream.runForEach(value => Queue.offer(second, value)),
			Effect.forkChild
		)
		assert.deepStrictEqual(yield* Queue.take(second), reset)

		yield* TestClock.adjust('5 seconds')
		assert.strictEqual(yield* Queue.size(first), 0)
		assert.strictEqual(yield* Queue.size(second), 0)
		assert.strictEqual(yield* Ref.get(reads), 1)

		const risen = row(3_607_000, 6)
		yield* PubSub.publish(changes, {error: Option.none(), rows: [risen]})
		const update = yield* Queue.take(first)
		assert.deepStrictEqual(yield* Queue.take(second), update)
		assert.deepStrictEqual(Array.map(update.upsert, Struct.get('samples')), [
			[{cpu: Option.none(), memory: 6, time: DateTime.makeUnsafe(3_607_000)}]
		])
		assert.strictEqual(update.revision, 1)
		// The same minute with another process joined sends that process alone.
		const joined = ProcessPeak.make(
			pipe(risen.processes, Array.getUnsafe(0), Struct.assign({key: `${EXECUTABLE_TRACK_PREFIX}git`}))
		)
		yield* PubSub.publish(changes, {
			error: Option.none(),
			rows: [ProcessMinute.make(Struct.assign(risen, {processes: [...risen.processes, joined]}))]
		})
		assert.deepStrictEqual(Array.map((yield* Queue.take(first)).upsert, Struct.get('key')), [joined.key])
		yield* Queue.take(second)
		// A minute partly inside the hour stays until all of it has left.
		yield* TestClock.adjust('55 seconds')
		assert.strictEqual(yield* Queue.size(second), 0)
		yield* TestClock.adjust('1 minute')
		const expired = yield* Queue.take(second)
		assert.deepStrictEqual(expired.remove, [1])
		assert.isEmpty(expired.upsert)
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

function reading(time: number, ...processes: readonly Process[]) {
	return {readings: Array.map(processes, process => ({app: APP, process})), time: DateTime.makeUnsafe(time)}
}

it('keeps each process at its highest within a minute, a brief or reused one apart, and what did not rise as it was', () => {
	const steady = worker('abcdef', 25, Option.some(4))
	const [, first] = joinReading(keyedMinutes([]), reading(1000, steady, worker('bcdefa', 26, Option.none())))
	const spiked = Process.make(Struct.assign(worker('cdefab', 26, Option.some(90)), {memory: 5}))
	const [, second] = joinReading(first, reading(2000, steady, spiked))
	const [rows, held] = joinReading(
		second,
		reading(3000, steady, Process.make(Struct.assign(spiked, {cpu: Option.some(2), memory: 7})))
	)
	assert.deepStrictEqual(
		Array.map(rows, found =>
			Array.map(found.processes, peak => [peak.cpu, peak.memory, DateTime.toEpochMillis(peak.time)])
		),
		[
			[
				[Option.some(4), 10, 1000],
				[Option.none(), 10, 1000],
				[Option.some(90), 7, 3000]
			]
		]
	)
	// Nothing rose, so the minute is the very one already sent.
	const [again] = joinReading(held, reading(4000, steady))
	assert.strictEqual(again[0]?.processes, rows[0]?.processes)
	// The next minute starts over.
	const [next] = joinReading(held, reading(61_000, steady))
	assert.deepStrictEqual(
		Array.map(next, found => [found.minute, found.processes.length]),
		[[1, 1]]
	)
})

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
		function frame(revision: number, ...processes: readonly Process[]) {
			const [rows] = joinReading(keyedMinutes([]), reading(1000 + revision * 60_000, ...processes))
			return packAppHistory({
				remove: [],
				revision,
				status,
				upsert: Array.map(rows, found => Tuple.make(found.minute, found.processes))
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
