import {assert, it} from '@effect/vitest'

import {DateTime, Option, Schema} from 'effect'

import {ConnectionGeneration, ConnectionItem, ServerId} from './contract.ts'
import {connectionItem} from './server.ts'

it('projects only a hostname from the connector address', () => {
	const projected = connectionItem({
		addedAt: DateTime.makeUnsafe(0),
		error: Option.none(),
		generation: ConnectionGeneration.make('gen'),
		icons: [],
		id: ServerId.make('sample'),
		instructions: Option.none(),
		issuer: Option.none(),
		mode: 'public',
		name: 'Sample',
		names: [],
		scope: Option.none(),
		status: 'Connected',
		tools: 2,
		url: 'https://mcp.example.test:8443/path?key=fixture-wire-marker'
	})
	assert.deepStrictEqual(Schema.encodeSync(ConnectionItem)(projected), {
		host: 'mcp.example.test',
		icons: [],
		id: 'sample',
		name: 'Sample',
		names: [],
		status: 'Connected',
		tools: 2
	})
})
