import {assert, it} from '@effect/vitest'

import {Array, DateTime, Effect, Fiber, Number, Option, PubSub, Queue, Ref, Result, Stream, pipe} from 'effect'

import {TestClock} from 'effect/testing'

import {ProcessSample, ProcessTrack, ProcessUsage} from './contract.ts'
import type {AppHistoryFrame} from './contract.ts'
import {makeAppHistories} from './processes.ts'
import type {ProcessUpdate} from './processes.ts'

import {AppId, AppRequest, EXECUTABLE_TRACK_PREFIX, ProcessLabel} from '#inventory/contract.ts'
import {DeployError} from '#machine/contract.ts'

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
