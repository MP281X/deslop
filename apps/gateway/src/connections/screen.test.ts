import {assert, it} from '@effect/vitest'

import {DateTime, Option} from 'effect'
import type {Schema} from 'effect'

import {ConnectionGeneration, FailureReason, ServerHost, ServerId, WatchedConnection} from './contract.ts'
import {markOf, serverRows, serverState} from './screen.ts'

function watched(patch: Partial<Schema.Struct.Type<typeof WatchedConnection.fields>> = {}) {
	return WatchedConnection.make({
		addedAt: DateTime.makeUnsafe(0),
		error: Option.none(),
		generation: ConnectionGeneration.make('current'),
		host: ServerHost.make('other.fixture.invalid'),
		id: ServerId.make('other'),
		name: 'Other',
		names: ['search'],
		status: 'Connected',
		tools: 1,
		...patch
	})
}

const connected = watched()

it('offers Reconnect only where the server needs it, and says why beside it', () => {
	const [healthy] = serverRows([connected], {})
	assert.deepStrictEqual(healthy?.action, Option.none())
	assert.deepStrictEqual(healthy?.problem, Option.none())
	const failing = [watched({error: Option.some(FailureReason.cases.Timeout.make({}))})]
	const [timedOut] = serverRows(failing, {})
	assert.deepStrictEqual(timedOut?.action, Option.some('Reconnect'))
	assert.deepStrictEqual(timedOut?.problem, Option.some('It did not answer in time'))
	const [connecting] = serverRows(failing, {[connected.id]: 'Connecting…'})
	assert.deepStrictEqual(connecting?.problem, Option.some('Connecting…'))
	assert.deepStrictEqual(connecting?.action, Option.none())
	const [checking] = serverRows([watched({error: Option.some(FailureReason.cases.AwaitingDiscovery.make({}))})], {})
	assert.deepStrictEqual(checking?.action, Option.none())
	assert.deepStrictEqual(serverRows([watched({status: 'Not connected'})], {})[0]?.action, Option.some('Sign in'))
})

it('gives a logo only to the server that really is that app or service, whatever its short id', () => {
	assert.isTrue(Option.isSome(markOf(Option.some({host: 'auth.mp281x.xyz'}))))
	assert.isTrue(Option.isSome(markOf(Option.some({host: 'api.mobbin.com'}))))
	assert.isTrue(Option.isSome(markOf(Option.some({host: 'app.dualos.ai'}))))
	assert.isTrue(Option.isNone(markOf(Option.some({host: 'auth.fixture.invalid'}))))
	assert.isTrue(Option.isNone(markOf(Option.some({host: 'mobbin.fixture.invalid'}))))
	assert.isTrue(Option.isNone(markOf(Option.none())))
})

it('shows a single warning and Sign in when authorization expired, even after a failure', () => {
	const [expired] = serverRows(
		[watched({error: Option.some(FailureReason.cases.Timeout.make({})), status: 'Expired'})],
		{}
	)
	assert.isDefined(expired)
	assert.deepStrictEqual(expired.action, Option.some('Sign in'))
	assert.deepStrictEqual(serverState(expired), {
		label: 'Expired',
		problem: Option.some('Authorization expired'),
		state: 'warning'
	})
})
