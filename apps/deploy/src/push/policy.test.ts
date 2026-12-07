import {assert, it} from '@effect/vitest'

import {DateTime, Option} from 'effect'

import {persistentStops} from './policy.ts'

import {InventoryItem, ItemId, UnitId} from '#inventory/contract.ts'

const failure = Option.some({at: Option.some(DateTime.makeUnsafe(0)), reason: 'Exited with code 1'})
const service = InventoryItem.make({
	detail: '',
	failure,
	health: 'error',
	id: ItemId.make('user:deslop-deploy-caddy.service'),
	kind: 'service',
	name: UnitId.make('deslop-deploy-caddy.service'),
	scope: Option.some('user'),
	state: 'failed',
	url: Option.none()
})

function observed(time: number, item: InventoryItem, options: {readonly stale: boolean}) {
	return persistentStops({
		items: [item],
		sources: [{error: Option.liftPredicate('unavailable', () => options.stale), name: 'User services'}],
		time: DateTime.makeUnsafe(time)
	})
}

it('opens an unexpectedly stopped service after five minutes, not a recently failed or recovered one', () => {
	assert.deepStrictEqual(observed(299_999, service, {stale: false}), [])
	assert.deepStrictEqual(observed(300_000, service, {stale: false}), [
		{id: service.id, name: 'deploy-caddy', stoppedAt: DateTime.makeUnsafe(0)}
	])
	assert.deepStrictEqual(observed(300_000, {...service, running: true}, {stale: false}), [])
	assert.deepStrictEqual(
		observed(300_000, {...service, failure: Option.none(), health: 'quiet', state: 'inactive'}, {stale: false}),
		[]
	)
	assert.deepStrictEqual(observed(300_000, {...service, scheduled: Option.some(true)}, {stale: false}), [])
	assert.deepStrictEqual(observed(300_000, service, {stale: true}), [])
})
