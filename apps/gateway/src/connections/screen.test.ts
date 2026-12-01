import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Option} from 'effect'

import {ConnectionGeneration, ServerHost, ServerId} from './contract.ts'
import type {WatchedConnection} from './contract.ts'
import {serverRows} from './screen.ts'

it('draws only this server’s bucket and never shows the old generation’s counts or timeline', () => {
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
	const range = {
		count: 3,
		from: DateTime.makeUnsafe(0),
		sampledAt: DateTime.makeUnsafe(180_000),
		size: Duration.minutes(1),
		to: DateTime.makeUnsafe(180_000)
	}
	const row = serverRows([old], {range, report: [held]})[0]
	assert.strictEqual(row?.item.summary, 'Connected · 1 tool · 14 calls')
	assert.deepStrictEqual(
		Array.map(row?.trend ?? [], bucket => Option.getOrUndefined(bucket.value)),
		[96, 4]
	)
	const replaced = serverRows([replacement], {range, report: [held]})[0]
	assert.strictEqual(replaced?.item.summary, 'Connected · 1 tool')
	assert.isUndefined(replaced?.trend)
	assert.strictEqual(
		serverRows([replacement], {
			range,
			report: [{generation: replacement.generation, id: replacement.id, series: []}]
		})[0]?.item.summary,
		'Connected · 1 tool · 0 calls'
	)
	assert.strictEqual(
		serverRows([{...old, status: 'Not connected'}], {range, report: [held]})[0]?.item.summary,
		'1 tool last seen · 14 calls · other.fixture.invalid'
	)
})
