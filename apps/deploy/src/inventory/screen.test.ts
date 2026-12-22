import {assert, it} from '@effect/vitest'

import {Array, DateTime, Option, Schema, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {InventoryItem, InventoryWatch, ItemId, ProcessTrack, SourceRead, UnitId} from './contract.ts'
import {absenceConfirmed} from './screen.ts'
import {listRow, rowOrder, workloads} from './shared.ts'

const SERVICE = InventoryItem.make({
	active: true,
	detail: '',
	id: ItemId.make('user:app.service'),
	kind: 'service',
	name: UnitId.make('app.service'),
	scope: Option.some('user'),
	state: 'active',
	url: Option.none()
})

function unit(name: string, health: InventoryItem['health'], memory: number) {
	return InventoryItem.make({
		active: true,
		detail: '',
		health,
		id: ItemId.make(`user:${name}.service`),
		kind: 'service',
		name: UnitId.make(`${name}.service`),
		processes: Option.some([
			Schema.decodeSync(ProcessTrack)({key: 'executable:node', label: {detail: '', name: 'node'}, memory})
		]),
		scope: Option.some('user'),
		state: 'active',
		url: Option.none()
	})
}

function named(memory: {readonly alpha: number; readonly beta: number}) {
	return pipe(
		workloads([unit('beta', 'quiet', memory.beta), unit('gamma', 'error', 5), unit('alpha', 'quiet', memory.alpha)]),
		Array.sort(rowOrder),
		Array.map(found => found.item.name)
	)
}

it('lists problems first, then by name, whatever memory each holds', () => {
	const order = ['gamma.service', 'alpha.service', 'beta.service']
	assert.deepStrictEqual(named({alpha: 1, beta: 900}), order)
	assert.deepStrictEqual(named({alpha: 900, beta: 1}), order)
})

it('only confirms a missing or filtered row after its collector succeeds', () => {
	const filtered = {...SERVICE, active: false, state: 'inactive'}
	const snapshot = InventoryWatch.make({
		host: Option.none<string>(),
		rows: Array.map(workloads([filtered]), listRow),
		scopeOrigin: Option.none<string>(),
		sources: [SourceRead.make({error: Option.none<string>(), name: 'User services'})],
		time: DateTime.makeUnsafe(0)
	})
	assert.isTrue(absenceConfirmed(AsyncResult.success(snapshot), filtered.id))
	assert.isTrue(absenceConfirmed(AsyncResult.success(snapshot), ItemId.make('not-a-route')))
	assert.isFalse(
		absenceConfirmed(
			AsyncResult.success(
				InventoryWatch.make(
					Struct.assign(snapshot, {
						sources: [SourceRead.make({error: Option.some('unreachable'), name: 'User services'})]
					})
				)
			),
			filtered.id
		)
	)
})
