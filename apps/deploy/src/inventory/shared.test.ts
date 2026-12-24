import {assert, it} from '@effect/vitest'

import {Array, Option, Struct} from 'effect'

import {ExposureName, InventoryItem, ItemId, UnitId} from './contract.ts'
import type {ServiceScope} from './contract.ts'
import {workloads} from './shared.ts'

import {processOwner} from '#processes/shared.ts'

const EXPOSURE = InventoryItem.make({
	id: ItemId.make('exposure:app'),
	kind: 'exposure',
	name: ExposureName.make('app'),
	port: Option.some(5173),
	state: 'active',
	url: Option.some('https://app.example.com')
})

// A service of one name under a manager.
function service(name: string, scope: ServiceScope) {
	return InventoryItem.make({
		active: true,
		id: ItemId.make(`${scope}:${name}`),
		kind: 'service',
		name: UnitId.make(name),
		scope: Option.some(scope),
		state: 'active',
		url: Option.none()
	})
}

it('attributes nested agent slices to their owning service', () => {
	assert.deepStrictEqual(
		processOwner(
			'0::/user.slice/user-1000.slice/user@1000.service/app.slice/app-t3code.slice/app-t3code-agents.slice/agent.scope\n'
		),
		Option.some('service:user:t3code.service')
	)
	assert.deepStrictEqual(processOwner('0::/system.slice/scope.service\n'), Option.some('service:system:scope.service'))
})

it('keeps the address of an app that is down', () => {
	assert.deepStrictEqual(
		Array.map(
			workloads([{...service('deslop-app.service', 'user'), active: false, owned: Option.some(true)}, EXPOSURE]),
			row => [row.item.name, Array.map(row.exposures, Struct.get('id'))]
		),
		[['deslop-app.service', [EXPOSURE.id]]]
	)
})

it('lists an idle user job between starts and hides routine packaged timers', () => {
	const job = {...service('refresh-index.service', 'user'), active: false, scheduled: Option.some(true)}
	assert.deepStrictEqual(
		Array.map(workloads([job]), row => row.item.id),
		[job.id]
	)
	assert.deepStrictEqual(workloads([{...job, packaged: Option.some(true)}]), [])
	assert.deepStrictEqual(workloads([{...job, scheduled: Option.none()}]), [])
})
