import {assert, it} from '@effect/vitest'

import {Array, HashMap, Option} from 'effect'

import {InventoryItem, ItemId, UnitId} from './contract.ts'
import {menuItems, rowMenu} from './screen.ts'

function stoppable(name: string) {
	const item = InventoryItem.make({
		active: true,
		detail: '',
		id: ItemId.make(`user:${name}`),
		kind: 'service',
		name: UnitId.make(name),
		owned: Option.some(true),
		scope: Option.some('user'),
		state: 'running',
		url: Option.none()
	})
	return Option.exists(rowMenu(true, false, {exposures: [], item, listeners: []}, HashMap.empty()), menu =>
		Array.some(menuItems(menu), action => action.id === `stop:user:${name}`)
	)
}

it('never offers Stop on Deploy or Auth, which would end the way back to start them', () => {
	assert.isFalse(stoppable('deslop-deploy.service'))
	assert.isFalse(stoppable('deslop-auth.service'))
})

it('offers Stop on another owned service, even one named like Auth', () => {
	assert.isTrue(stoppable('auth.service'))
})
