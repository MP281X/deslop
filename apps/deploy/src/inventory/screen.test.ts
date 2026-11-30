import {assert, it} from '@effect/vitest'

import {Array, DateTime, Option} from 'effect'

import {InventoryItem, ItemId} from './contract.ts'
import {appDetail, freePorts, reachRequest} from './screen.ts'

function listener(address: string, protocol: Option.Option.Value<InventoryItem['protocol']>) {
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
	const tcp = listener('127.0.0.1:5173', 'tcp')
	const row = {
		exposures: [],
		item: InventoryItem.make({
			detail: '',
			id: ItemId.make('container:app'),
			kind: 'container',
			name: 'app',
			state: 'running',
			url: Option.none()
		}),
		listeners: [listener('0.0.0.0:5173', 'udp'), listener('100.68.201.107:5173', 'tcp'), tcp]
	}
	const rows = [row]
	const free = freePorts(rows)
	assert.deepStrictEqual(
		Array.map(appDetail(row, rows, {free, menu: Option.none}, DateTime.makeUnsafe(0)).ports, port => port.label),
		[':5173']
	)
	assert.deepStrictEqual(
		Option.map(reachRequest('reach-tailnet.0', row, free), request => request.port.id),
		Option.some(tcp.id)
	)
})
