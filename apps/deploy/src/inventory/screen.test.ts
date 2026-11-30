import {assert, it} from '@effect/vitest'

import {Array, Option, pipe} from 'effect'

import {InventoryItem, ItemId, UnitId} from './contract.ts'
import {freePorts, reachRequest, rowMenu, splitAction} from './screen.ts'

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

function listener(port: number) {
	const address = `127.0.0.1:${port}`
	return InventoryItem.make({
		address: Option.some(address),
		detail: '',
		http: Option.some(true),
		id: ItemId.make(`port:tcp:${address}`),
		kind: 'port',
		name: address,
		port: Option.some(port),
		process: Option.some('app'),
		protocol: Option.some('tcp'),
		state: 'LISTEN',
		url: Option.none()
	})
}

const FIRST = listener(5173)
const SECOND = listener(5174)

function row(...listeners: InventoryItem[]) {
	return {exposures: [], item: SERVICE, listeners}
}

function reachChoice() {
	const original = row(FIRST, SECOND)
	return pipe(
		rowMenu(true, false, original, freePorts([original])),
		Option.getOrThrow,
		menu => Array.findFirst(menu.rest, item => item.label === 'Reach: Tailnet :5173'),
		Option.getOrThrow,
		item => splitAction(item.id)
	)
}

it('keeps a Reach choice on its named listener when free ports reorder', () => {
	const choice = reachChoice()
	const refreshed = row(SECOND, FIRST)
	const request = reachRequest(choice.action, refreshed, freePorts([refreshed]))
	assert.strictEqual(choice.id, refreshed.item.id)
	assert.deepStrictEqual(
		Option.map(request, found => ({id: found.port.id, kind: found.kind, port: found.port.port})),
		Option.some({id: FIRST.id, kind: 'tailnet', port: FIRST.port})
	)
})

it('does not resolve a Reach choice after its named listener disappears', () => {
	const choice = reachChoice()
	const refreshed = row(SECOND)
	assert.deepStrictEqual(reachRequest(choice.action, refreshed, freePorts([refreshed])), Option.none())
})
