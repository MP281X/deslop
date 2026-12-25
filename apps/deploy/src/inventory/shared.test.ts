import {assert, it} from '@effect/vitest'

import {Array, Option} from 'effect'

import {ExposureName, HttpsExposure, InventoryItem, ItemId} from './contract.ts'
import {workloads} from './shared.ts'

// A service of the user's that nothing runs now.
function service(name: string, fields: Partial<InventoryItem>) {
	return InventoryItem.make({id: ItemId.make(`user:${name}`), kind: 'service', name, state: 'dead', ...fields})
}

it('keeps the address of an app that is down', () => {
	const site = HttpsExposure.make({
		failure: Option.none(),
		id: ItemId.make('exposure:app'),
		name: ExposureName.make('app'),
		port: 5173,
		url: 'https://app.example.com'
	})
	const item = service('deslop-app.service', {app: Option.some('app')})
	assert.deepStrictEqual(workloads({errors: [], exposures: [site], host: 'orion', items: [item]}), [
		{item, site: Option.some(site)}
	])
})

it('lists an idle user job between starts and hides routine packaged timers', () => {
	assert.deepStrictEqual(
		Array.map(
			[{scheduled: true}, {packaged: true, scheduled: true}, {}],
			fields =>
				workloads({errors: [], exposures: [], host: 'orion', items: [service('refresh-index.service', fields)]}).length
		),
		[1, 0, 0]
	)
})
