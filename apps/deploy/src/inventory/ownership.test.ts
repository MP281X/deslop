import {assert, it} from '@effect/vitest'

import {Option} from 'effect'

import {InventoryItem, ItemId, PortOwner} from './contract.ts'
import type {ReadSocket} from './listeners.ts'
import {portOwner} from './ownership.ts'

function socket(address: string, ...identities: ReadSocket['identities']) {
	return {
		identities,
		item: InventoryItem.make({
			address: Option.some(address),
			detail: '',
			id: ItemId.make(`port:tcp:${address}`),
			kind: 'port',
			name: address,
			port: Option.some(5173),
			protocol: Option.some('tcp'),
			state: 'LISTEN',
			url: Option.none()
		})
	} satisfies ReadSocket
}

it('distinguishes readable absence, unknown or ambiguous ownership, and one verified service', () => {
	const known = {owner: 'user:app.service', stamp: '42:100'}
	const loopback = socket('127.0.0.1:5173', Option.some(known))
	const v6 = socket('[::1]:5173', Option.some(known))
	const nameless = socket('0.0.0.0:5173')
	const shared = socket('0.0.0.0:5173', Option.some(known), Option.none())
	const other = socket('*:5173', Option.some({owner: 'user:other.service', stamp: '43:101'}))
	assert.strictEqual(portOwner({containers: [], listeners: [loopback]}, 5174)._tag, 'Absent')
	assert.strictEqual(portOwner({containers: [], listeners: [v6]}, 5173)._tag, 'Absent')
	assert.strictEqual(portOwner({containers: [], listeners: [nameless]}, 5173)._tag, 'Unavailable')
	assert.strictEqual(portOwner({containers: [], listeners: [shared]}, 5173)._tag, 'Unavailable')
	assert.strictEqual(portOwner({containers: [], listeners: [loopback, other]}, 5173)._tag, 'Unavailable')
	assert.deepStrictEqual(
		portOwner({containers: [], listeners: [loopback, v6]}, 5173),
		PortOwner.cases.Found.make(known)
	)
})
