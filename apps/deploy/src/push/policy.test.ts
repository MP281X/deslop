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

function observed(time: number, item: InventoryItem, stale = false) {
	return persistentStops({
		items: [item],
		sources: [{error: Option.liftPredicate('unavailable', () => stale), name: 'User services'}],
		time: DateTime.makeUnsafe(time)
	})
}

it('opens an unexpectedly stopped service after five minutes, not a recently failed or recovered one', () => {
	assert.deepStrictEqual(observed(299_999, service), [])
	assert.deepStrictEqual(observed(300_000, service), [{id: service.id, name: 'deploy-caddy', stoppedAt: 0}])
	assert.deepStrictEqual(observed(300_000, {...service, running: true}), [])
	assert.deepStrictEqual(
		observed(300_000, {...service, failure: Option.none(), health: 'quiet', state: 'inactive'}),
		[]
	)
	assert.deepStrictEqual(observed(300_000, {...service, scheduled: Option.some(true)}), [])
	assert.deepStrictEqual(observed(300_000, service, true), [])
})
