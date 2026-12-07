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
	names: ['search'],
	status: 'Connected',
	tools: 1
}

it('offers Reconnect only where the server needs it, and says where it answers', () => {
	const [healthy] = serverRows([connected], Option.none())
	assert.deepStrictEqual(healthy?.action, Option.none())
	assert.strictEqual(healthy?.state, 'Connected')
	assert.strictEqual(healthy?.detail, 'other.fixture.invalid')
	const [failing] = serverRows(
		[{...connected, error: Option.some(FailureReason.cases.Timeout.make({}))}],
		Option.none()
	)
	assert.deepStrictEqual(failing?.action, Option.some('Reconnect'))
	assert.strictEqual(failing?.state, 'It did not answer in time')
	assert.deepStrictEqual(
		serverRows([{...connected, status: 'Not connected'}], Option.none())[0]?.action,
		Option.some('Connect')
	)
})

it('gives a logo only to the server that really is that app or service, whatever its short id', () => {
	assert.isTrue(Option.isSome(markOf(Option.some({host: 'auth.mp281x.xyz'}))))
	assert.isTrue(Option.isSome(markOf(Option.some({host: 'api.mobbin.com'}))))
	assert.isTrue(Option.isSome(markOf(Option.some({host: 'app.dualos.ai'}))))
	assert.isTrue(Option.isNone(markOf(Option.some({host: 'auth.fixture.invalid'}))))
	assert.isTrue(Option.isNone(markOf(Option.some({host: 'mobbin.fixture.invalid'}))))
	assert.isTrue(Option.isNone(markOf(Option.none())))
})
