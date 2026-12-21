import {assert, it} from '@effect/vitest'

import {Array, Schema, Struct} from 'effect'

import {StatusJson, onlinePeers} from './contract.ts'

it('lists only online peers on our own tailnet with an owner and no tags', () => {
	const phone = {DNSName: 'iphone-duo.demo.ts.net.', InNetworkMap: true, OS: 'iOS', Online: true, UserID: 1}
	const status = Schema.decodeSync(StatusJson)(
		Schema.encodeSync(Schema.fromJsonString(Schema.Unknown))({
			Peer: {
				foreign: {...phone, DNSName: 'guest.other.ts.net.'},
				malformed: {Online: true},
				missing: {...phone, UserID: 2},
				offline: {...phone, Online: false},
				old: {...phone, InNetworkMap: false},
				phone,
				shared: {...phone, ShareeNode: true},
				tagged: {...phone, Tags: ['tag:server']}
			},
			Self: {DNSName: 'worker.demo.ts.net.', UserID: 1},
			User: {1: {DisplayName: 'Sam Park', ID: 1, LoginName: 'sam@github'}}
		})
	)
	assert.deepStrictEqual(Array.map(onlinePeers(status), Struct.get('name')), ['iphone-duo'])
})
