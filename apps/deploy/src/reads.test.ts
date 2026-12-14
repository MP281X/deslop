import {assert, it} from '@effect/vitest'

import {Array, DateTime, Effect, Option, Schema} from 'effect'

import {SavedDeploy} from './reads.ts'

import {
	AppId,
	InventoryItem,
	InventoryWatch,
	ItemId,
	Process,
	ProcessId,
	ProcessLabel,
	SourceRead,
	UnitId
} from '#inventory/contract.ts'
import {AppHour, MachineHistory, ProcessHistory} from '#metrics/contract.ts'

const now = DateTime.makeUnsafe('2026-12-14T12:00:00Z')
const app = AppId.make('service:user:deslop-web.service')
const label = ProcessLabel.make({detail: '', name: 'node'})

const watch = InventoryWatch.make({
	items: [
		InventoryItem.make({
			detail: '',
			failure: Option.some({at: Option.none(), reason: 'exit 1'}),
			id: ItemId.make('user:deslop-web.service'),
			kind: 'service',
			name: UnitId.make('deslop-web.service'),
			owned: Option.some(true),
			processes: Option.some([
				Process.make({
					cpu: Option.none(),
					label,
					memory: 1,
					name: 'node --token=x',
					parent: ProcessId.make(1),
					pid: ProcessId.make(2)
				})
			]),
			running: true,
			scope: Option.some('user'),
			state: 'running',
			url: Option.none()
		})
	],
	scopeOrigin: Option.none(),
	sources: [SourceRead.make({error: Option.some('unreachable'), name: 'Docker'})],
	time: now
})

const history = MachineHistory.make({
	disks: [],
	error: Option.some('sampler stopped'),
	latestCpu: Option.none(),
	load: [],
	samples: [],
	stale: false,
	time: now
})

const hour = AppHour.make({
	processError: Option.some('ps failed'),
	processes: [ProcessHistory.make({key: 'executable:node', label, samples: []})],
	restartError: Option.some('journal failed'),
	restartPending: true,
	restarts: Array.makeBy(30, minutes => DateTime.subtract(now, {minutes})),
	time: now
})

it.effect(
	'keeps no failures, processes, errors or old restarts, and survives the trip to disk',
	Effect.fnUntraced(function* () {
		const saved = SavedDeploy.keep(
			watch,
			{app: Option.some({hour, id: app}), machine: Option.some(history), range: '1h'},
			Option.none()
		)
		const item = Option.getOrThrow(Array.head(saved.inventory.items))
		assert.isTrue(Option.isNone(item.failure) && Option.isNone(item.processes))
		assert.isTrue(Option.isNone(Option.getOrThrow(Array.head(saved.inventory.sources)).error))
		const kept = Option.getOrThrow(saved.app).hour
		assert.deepStrictEqual(
			[kept.processes, kept.processError, kept.restartError, kept.restartPending],
			[[], Option.none(), Option.none(), false]
		)
		assert.strictEqual(kept.restarts.length, 20)
		const machine = Option.getOrThrow(saved.machine)
		assert.isTrue(Option.isNone(machine.history.error) && machine.history.stale && machine.range === '1h')
		const Text = Schema.fromJsonString(SavedDeploy)
		assert.deepStrictEqual(yield* Schema.decodeEffect(Text)(yield* Schema.encodeEffect(Text)(saved)), saved)
	})
)

it('holds the chart and app of the copy before while the route reads neither', () => {
	const previous = SavedDeploy.keep(
		watch,
		{app: Option.some({hour, id: app}), machine: Option.some(history), range: '1h'},
		Option.none()
	)
	const next = SavedDeploy.keep(
		watch,
		{app: Option.none(), machine: Option.none(), range: '24h'},
		Option.some(previous)
	)
	assert.deepStrictEqual(next.app, previous.app)
	assert.deepStrictEqual(next.machine, previous.machine)
})
