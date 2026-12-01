import {assert, it} from '@effect/vitest'

import {DateTime, Option} from 'effect'

import {ConnectionGeneration, ServerHost, ServerId} from './contract.ts'
import type {WatchedConnection} from './contract.ts'
import {serverRows} from './screen.ts'

it('keeps a removed generation’s report off the server that reuses its ID', () => {
	const old: WatchedConnection = {
		error: Option.none(),
		generation: ConnectionGeneration.make('previous'),
		host: ServerHost.make('other.fixture.invalid'),
		icons: [],
		id: ServerId.make('other'),
		name: 'Other',
		status: 'Connected',
		tools: 1
	}
	const replacement = {...old, generation: ConnectionGeneration.make('replacement')}
	const held = {generation: old.generation, id: old.id, series: [{at: DateTime.makeUnsafe(0), calls: 14}]}
	assert.strictEqual(serverRows([old], [held])[0]?.item.trailing, '14 calls')
	assert.isUndefined(serverRows([replacement], [held])[0]?.item.trailing)
	assert.strictEqual(
		serverRows([replacement], [{generation: replacement.generation, id: replacement.id, series: []}])[0]?.item.trailing,
		'0 calls'
	)
})
