import {NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {
	Array,
	Context,
	DateTime,
	Duration,
	Effect,
	FileSystem,
	Function,
	Layer,
	Number,
	Option,
	Record,
	Ref,
	Stream,
	Struct,
	pipe
} from 'effect'

import {ChildProcessSpawner} from 'effect/process'
import {TestClock} from 'effect/testing'

import {layerDataStore} from '@deslop/runtime/server/store'

import {HistoryQuery} from './contract.ts'
import {Metrics} from './server.ts'

import {AppId, AppRequest, Process, ProcessId, ProcessLabel, Snapshot} from '#inventory/contract.ts'
import {Inventory} from '#inventory/server.ts'

const BUSY = AppId.make('service:system:app.service')

function busyReading(current: {readonly cpu: number; readonly names: readonly string[]; readonly time: number}) {
	return {
		readings: Array.map(current.names, name => ({
			app: BUSY,
			process: Process.make({
				cpu: Option.some(current.cpu),
				instance: Option.some(name),
				label: ProcessLabel.make({detail: '', name}),
				memory: 10,
				name,
				parent: ProcessId.make(1),
				pid: ProcessId.make(2)
			})
		})),
		time: DateTime.makeUnsafe(current.time)
	}
}

it.layer(NodeServices.layer)(test => {
	test.effect(
		'reports repeated app sampling timeouts without losing machine totals and clears the warning on a successful read',
		Effect.fnUntraced(function* () {
			// The first app reading is in the bucket before the timeouts.
			yield* TestClock.setTime(9000)
			const slow = yield* Ref.make(false)
			const second = Effect.map(DateTime.now, DateTime.toEpochSeconds)
			const contents: Record<string, Effect.Effect<string>> = {
				'/proc/loadavg': Effect.succeed('1 2 3'),
				'/proc/meminfo': Effect.succeed('MemTotal: 4096 kB\nMemAvailable: 1024 kB'),
				'/proc/stat': Effect.map(
					second,
					value => `cpu ${100 + value + Number.max(0, value - 19) * 2} 0 100 ${600 + value} 0 0 0 0`
				),
				'/proc/uptime': Effect.map(second, value => `${100 + value} 0`),
				'/sys/fs/cgroup/app.service/cpu.stat': Effect.flatMap(Ref.get(slow), value => {
					if (value) return Effect.never
					return Effect.succeed('usage_usec 5000000')
				}),
				'/sys/fs/cgroup/app.service/memory.stat': Effect.succeed('anon 1048576\nkernel 0\nslab_reclaimable 0\nshmem 0')
			}
			const files = FileSystem.layerNoop({
				readDirectory: path => {
					if (path !== '/sys/fs/cgroup') return Effect.die(`Unexpected directory: ${path}`)
					return Effect.succeed(['app.service'])
				},
				readFileString: path =>
					pipe(
						contents,
						Record.get(path),
						Option.getOrElse(() => Effect.die(`Unexpected file: ${path}`))
					)
			})
			const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()

			const metrics = Context.get(
				yield* Metrics.layer.pipe(
					Layer.provide([
						files,
						Layer.mock(Inventory, {
							appProcesses: Effect.map(DateTime.now, time => ({readings: [], time})),
							ensureFresh: Effect.void,
							snapshot: Effect.map(DateTime.now, time => Snapshot.make({items: [], sources: [], time}))
						}),
						Layer.mock(ChildProcessSpawner.ChildProcessSpawner, {spawn: Function.constant(Effect.never)})
					]),
					Layer.provide(layerDataStore(folder)),
					Layer.build
				),
				Metrics
			)
			const read = metrics.read(HistoryQuery.make({minutes: Duration.minutes(10)}))
			const warning = Option.some('Per-app metrics exceeded their sampling window.')

			yield* Ref.set(slow, true)
			yield* TestClock.adjust('2 seconds')
			assert.deepStrictEqual((yield* read).error, warning)
			yield* TestClock.adjust('2 seconds')
			const timedOut = yield* read
			assert.deepStrictEqual(timedOut.error, warning)
			const point = Option.getOrThrow(Array.last(timedOut.samples))
			assert.deepStrictEqual(point.apps, Option.none())
			assert.deepStrictEqual(point.cpu, Option.some(50))
			assert.strictEqual(Duration.toSeconds(point.memoryCoverage), 2)
			assert.strictEqual(point.memoryTotal, 4096 * 1024)
			assert.strictEqual(point.memoryUsed, 3072 * 1024)

			yield* Ref.set(slow, false)
			yield* TestClock.adjust('1 second')
			const recovered = yield* read
			assert.deepStrictEqual(recovered.error, Option.none())
			assert.deepStrictEqual(
				pipe(Array.last(recovered.samples), Option.flatMap(Struct.get('apps')), Option.map(Array.map(app => app.id))),
				Option.some([AppId.make('service:system:app.service')])
			)

			// The longer bucket includes the earlier 50% readings, but the newest delta is 75% in both.
			yield* TestClock.adjust('7 seconds')
			const short = yield* read
			const long = yield* metrics.read(HistoryQuery.make({minutes: Duration.days(30)}))
			assert.deepStrictEqual(short.latestCpu, Option.some(75))
			assert.deepStrictEqual(long.latestCpu, short.latestCpu)
			assert.notDeepEqual(
				Option.flatMap(Array.last(short.samples), Struct.get('cpu')),
				Option.flatMap(Array.last(long.samples), Struct.get('cpu'))
			)
		}, Effect.scoped)
	)

	test.effect(
		'joins a late reading to the minute already saved',
		Effect.fnUntraced(function* () {
			yield* TestClock.setTime(52_000)
			const latest = yield* Ref.make(busyReading({cpu: 85, names: ['node', 'git'], time: 52_000}))
			const folder = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
			const metrics = Context.get(
				yield* Metrics.layer.pipe(
					Layer.provide([
						FileSystem.layerNoop({}),
						Layer.mock(Inventory, {
							appProcesses: Ref.get(latest),
							ensureFresh: Effect.void,
							snapshot: Effect.map(DateTime.now, time => Snapshot.make({items: [], sources: [], time}))
						}),
						Layer.mock(ChildProcessSpawner.ChildProcessSpawner, {spawn: Function.constant(Effect.never)})
					]),
					Layer.provide(layerDataStore(folder)),
					Layer.build
				),
				Metrics
			)
			// The minute ends and is saved, then a scan taken before its end is read again.
			yield* TestClock.adjust('12 seconds')
			yield* Ref.set(latest, busyReading({cpu: 1, names: ['node'], time: 59_000}))
			yield* TestClock.adjust('20 seconds')
			const frame = Option.getOrThrow(yield* Stream.runHead(metrics.watchApp(AppRequest.make({id: BUSY}))))
			assert.deepStrictEqual(
				Array.map(frame.upsert, track => [track.label.name, Array.map(track.samples, Struct.get('cpu'))]),
				[
					['git', [Option.some(85)]],
					['node', [Option.some(85)]]
				]
			)
		}, Effect.scoped)
	)
})
