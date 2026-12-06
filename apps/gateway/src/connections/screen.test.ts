import {assert, it} from '@effect/vitest'

import {DateTime, Option} from 'effect'

import {ConnectionGeneration, FailureReason, ServerHost, ServerId} from './contract.ts'
import type {WatchedConnection} from './contract.ts'
import {markOf, serverRows} from './screen.ts'

const connected: WatchedConnection = {
	addedAt: DateTime.makeUnsafe(0),
	error: Option.none(),
	generation: ConnectionGeneration.make('current'),
	host: ServerHost.make('other.fixture.invalid'),
	icons: [],
	id: ServerId.make('other'),
	name: 'Other',
	status: 'Connected',
	tools: 1
}

it('offers Reconnect only where the server needs it, and says where it answers', () => {
	const [healthy] = serverRows([connected])
	assert.isUndefined(healthy?.action)
	assert.strictEqual(healthy?.state, 'Connected')
	assert.strictEqual(healthy?.detail, 'other.fixture.invalid')
	const [failing] = serverRows([{...connected, error: Option.some(FailureReason.cases.Timeout.make({}))}])
	assert.strictEqual(failing?.action, 'Reconnect')
	assert.strictEqual(failing?.state, 'It did not answer in time')
	assert.strictEqual(serverRows([{...connected, status: 'Not connected'}])[0]?.action, 'Connect')
})

it('gives a logo only to the server that really is that app or service, whatever its short id', () => {
	assert.isDefined(markOf({host: 'auth.mp281x.xyz'}))
	assert.isDefined(markOf({host: 'api.mobbin.com'}))
	assert.isDefined(markOf({host: 'app.dualos.ai'}))
	assert.isUndefined(markOf({host: 'auth.fixture.invalid'}))
	assert.isUndefined(markOf({host: 'mobbin.fixture.invalid'}))
	assert.isUndefined(markOf())
})
