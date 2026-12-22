import {assert, it} from '@effect/vitest'

import {Array, DateTime, Effect, Option, Schema} from 'effect'

import {SavedDeploy} from './reads.ts'

import {InventoryItem, InventoryRow, InventoryWatch, ItemId, Program, SourceRead, UnitId} from '#inventory/contract.ts'
import {MachineHistory} from '#metrics/contract.ts'

const now = DateTime.makeUnsafe('2026-12-14T12:00:00Z')

const watch = InventoryWatch.make({
	host: Option.none(),
	rows: [
		InventoryRow.make({
			exposures: [],
			item: InventoryItem.make({
				detail: '',
				failure: Option.some({at: Option.none(), reason: 'exit 1'}),
				id: ItemId.make('user:deslop-web.service'),
				kind: 'service',
				name: UnitId.make('deslop-web.service'),
				owned: Option.some(true),
				scope: Option.some('user'),
				state: 'running',
				url: Option.none()
			}),
			listeners: [],
			programs: [Program.make({count: 1, memory: 1e6, name: 'node'})]
		})
	],
	scopeOrigin: Option.none(),
	sources: [SourceRead.make({error: Option.some('unreachable'), name: 'Docker'})],
	time: now
})

const history = MachineHistory.make({
	disks: [],
	error: Option.some('sampler stopped'),
	points: [],
	stale: false,
	time: now
})

it.effect(
	'keeps no failures, programs or errors, and survives the trip to disk',
	Effect.fnUntraced(function* () {
		const saved = SavedDeploy.keep(watch, {machine: Option.some(history), range: '1h'}, Option.none())
		const row = Option.getOrThrow(Array.head(saved.inventory.rows))
		assert.isTrue(Option.isNone(row.item.failure))
		assert.deepStrictEqual(row.programs, [])
		assert.isTrue(Option.isNone(Option.getOrThrow(Array.head(saved.inventory.sources)).error))
		const machine = Option.getOrThrow(saved.machine)
		assert.isTrue(Option.isNone(machine.error) && machine.stale)
		const Text = Schema.fromJsonString(SavedDeploy)
		assert.deepStrictEqual(yield* Schema.decodeEffect(Text)(yield* Schema.encodeEffect(Text)(saved)), saved)
	})
)

it('holds the chart of the copy before while the route reads none over the same span', () => {
	const previous = SavedDeploy.keep(watch, {machine: Option.some(history), range: '1h'}, Option.none())
	const same = SavedDeploy.keep(watch, {machine: Option.none(), range: '1h'}, Option.some(previous))
	assert.deepStrictEqual(same.machine, previous.machine)
	const other = SavedDeploy.keep(watch, {machine: Option.none(), range: '24h'}, Option.some(previous))
	assert.isTrue(Option.isNone(other.machine))
})
