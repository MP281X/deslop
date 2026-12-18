import {assert, it} from '@effect/vitest'

import {Option} from 'effect'

import {heldAfter} from './screen.ts'

import {InventoryItem, ItemId, UnitId} from '#inventory/contract.ts'
import {itemOwner} from '#inventory/shared.ts'

function appOf(name: string) {
	const id = ItemId.make(`user:${name}.service`)
	return {
		id,
		item: InventoryItem.make({
			detail: '',
			id,
			kind: 'service',
			name: UnitId.make(`${name}.service`),
			owned: Option.some(true),
			processes: Option.none(),
			processesAt: Option.none(),
			scope: Option.some('user'),
			state: 'active',
			url: Option.none()
		})
	}
}

it('holds the home ranking from the first app opened until the last closes', () => {
	const stash = appOf('stash')
	const trips = appOf('trips')
	const apps = [stash, trips]
	const shown = [stash.id, trips.id]
	assert.deepStrictEqual(heldAfter({expanded: [], held: []}, apps, itemOwner(stash.item)), shown)
	const open = {expanded: [itemOwner(stash.item)], held: [trips.id, stash.id]}
	assert.deepStrictEqual(heldAfter(open, apps, itemOwner(trips.item)), open.held)
	assert.deepStrictEqual(heldAfter(open, apps, itemOwner(stash.item)), [])
	// An app opened elsewhere leaves nothing held, so the home's first press holds the order it shows.
	assert.deepStrictEqual(heldAfter({...open, held: []}, apps, itemOwner(trips.item)), shown)
})
