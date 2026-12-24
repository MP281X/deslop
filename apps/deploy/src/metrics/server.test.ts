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
	Struct,
	pipe
} from 'effect'

import {ChildProcessSpawner} from 'effect/process'
import {TestClock} from 'effect/testing'

import {layerDataStore} from '@deslop/runtime/server/store'

import {HistoryQuery} from './contract.ts'
import {Metrics} from './server.ts'

import {AppId, Snapshot} from '#inventory/contract.ts'
import {Inventory} from '#inventory/server.ts'

it.layer(NodeServices.layer)(test => {
	test.effect(
		'reports repeated app sampling timeouts without losing machine totals and clears the warning on a successful read',
		Effect.fnUntraced(function* () {
			// The first app reading is in the bucket before the timeouts.
			yield* TestClock.setTime(5000)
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
							ensureFresh: Effect.void,
							snapshot: Effect.map(DateTime.now, time => Snapshot.make({host: 'orion', items: [], sources: [], time}))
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
			yield* TestClock.adjust('6 seconds')
			assert.deepStrictEqual((yield* read).error, warning)
			yield* TestClock.adjust('5 seconds')
			const timedOut = yield* read
			assert.deepStrictEqual(timedOut.error, warning)
			const point = Option.getOrThrow(Array.last(Array.getSomes(timedOut.slots)))
			assert.deepStrictEqual(point.apps, Option.none())
			assert.deepStrictEqual(point.cpu, Option.some(50))
			assert.strictEqual(Duration.toSeconds(point.memoryCoverage), 2)
			assert.strictEqual(point.memoryTotal, 4096 * 1024)
			assert.strictEqual(point.memoryUsed, 3072 * 1024)

			yield* Ref.set(slow, false)
			yield* TestClock.adjust('4 seconds')
			const recovered = yield* read
			assert.deepStrictEqual(recovered.error, Option.none())
			assert.deepStrictEqual(
				pipe(
					Array.last(Array.getSomes(recovered.slots)),
					Option.flatMap(Struct.get('apps')),
					Option.map(Array.map(app => app.id))
				),
				Option.some([AppId.make('service:system:app.service')])
			)

			// The longer bucket includes the earlier 50% readings, but the newest delta is 75% in both.
			yield* TestClock.adjust('10 seconds')
			const short = yield* read
			const long = yield* metrics.read(HistoryQuery.make({minutes: Duration.days(30)}))
			assert.deepStrictEqual(short.latestCpu, Option.some(75))
			assert.deepStrictEqual(long.latestCpu, short.latestCpu)
			assert.notDeepEqual(
				Option.flatMap(Array.last(Array.getSomes(short.slots)), Struct.get('cpu')),
				Option.flatMap(Array.last(Array.getSomes(long.slots)), Struct.get('cpu'))
			)
		}, Effect.scoped)
	)
})
