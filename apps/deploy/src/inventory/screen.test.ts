import {assert, it} from '@effect/vitest'

import {Array, DateTime, HashMap, Option, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {InventoryItem, ItemId, UnitId} from './contract.ts'
import {absenceConfirmed} from './screen.ts'

import {actionsOf, appDetail, freePorts, menuItems, reachRequest, rowMenu, splitAction} from '#app-detail/screen.ts'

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
		rowMenu({admin: true, pending: false}, original, freePorts([original])),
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

function socket(address: string, protocol: Option.Option.Value<InventoryItem['protocol']>) {
	return InventoryItem.make({
		address: Option.some(address),
		detail: '',
		http: Option.some(protocol === 'tcp'),
		id: ItemId.make(`port:${protocol}:${address}`),
		kind: 'port',
		name: address,
		port: Option.some(5173),
		process: Option.some('app'),
		protocol: Option.some(protocol),
		state: 'LISTEN',
		url: Option.none()
	})
}

it('shows one port and reaches its proxyable HTTP socket', () => {
	const tcp = socket('127.0.0.1:5173', 'tcp')
	const container = {
		exposures: [],
		item: InventoryItem.make({
			detail: '',
			id: ItemId.make('container:app'),
			kind: 'container',
			name: 'app',
			state: 'running',
			url: Option.none()
		}),
		listeners: [socket('0.0.0.0:5173', 'udp'), socket('100.68.201.107:5173', 'tcp'), tcp]
	}
	const rows = [container]
	const free = freePorts(rows)
	assert.deepStrictEqual(
		Array.map(
			appDetail(
				container,
				rows,
				{free, menu: Option.none, process: Option.none()},
				DateTime.makeUnsafe(0),
				Option.none(),
				Option.none()
			).ports,
			port => port.label
		),
		[':5173']
	)
	const action = pipe(
		rowMenu({admin: true, pending: false}, container, free),
		Option.getOrThrow,
		menu => Array.findFirst(menu.rest, item => String.startsWith(item.label, 'Reach: Tailnet')),
		Option.getOrThrow,
		item => splitAction(item.id).action
	)
	assert.deepStrictEqual(
		Option.map(reachRequest(action, container, free), request => request.port.id),
		Option.some(tcp.id)
	)
})

it('offers Restart in the detail’s menu, named, never in a row’s own menu', () => {
	const owned = {exposures: [], item: {...SERVICE, owned: Option.some(true)}, listeners: []}
	const menu = rowMenu({admin: true, pending: false}, owned, HashMap.empty())
	assert.isTrue(
		Array.some(actionsOf(menu), action =>
			Array.some(action.menu ?? [], item => splitAction(item.id).action === 'restart')
		)
	)
	assert.isFalse(
		Option.exists(menu, found => Array.some(menuItems(found), action => splitAction(action.id).action === 'restart'))
	)
})

function reachLabels(port: InventoryItem) {
	const original = row(port)
	return Option.match(rowMenu({admin: true, pending: false}, original, freePorts([original])), {
		onNone: Array.empty<string>,
		onSome: menu => Array.map(menu.rest, item => item.label)
	})
}

it('offers Public only for a listener whose app has Auth', () => {
	assert.deepStrictEqual(reachLabels(FIRST), ['Reach: Tailnet'])
	assert.deepStrictEqual(reachLabels({...FIRST, publicHost: Option.some('app.example.com')}), [
		'Reach: Tailnet',
		'Reach: Public'
	])
})

it('only confirms a missing or filtered row after its collector succeeds', () => {
	const filtered = {...SERVICE, active: false, state: 'inactive'}
	const snapshot = {
		items: [filtered],
		scopeOrigin: Option.none<string>(),
		sources: [{error: Option.none<string>(), name: 'User services'}],
		time: DateTime.makeUnsafe(0)
	}
	assert.isTrue(absenceConfirmed(AsyncResult.success(snapshot), filtered.id))
	assert.isTrue(absenceConfirmed(AsyncResult.success(snapshot), ItemId.make('not-a-route')))
	assert.isFalse(
		absenceConfirmed(
			AsyncResult.success({...snapshot, sources: [{error: Option.some('unreachable'), name: 'User services'}]}),
			filtered.id
		)
	)
})
