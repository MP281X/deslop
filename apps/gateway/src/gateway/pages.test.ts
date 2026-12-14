import {assert, it} from '@effect/vitest'

import {Array, Option, Schema, Struct} from 'effect'

import {McpSchema} from 'effect/ai'

import {RemoteTool} from './contract.ts'
import {GATEWAY_PAGE_ID, MCP_APP_MIME, pageUnder, withAppPage} from './pages.ts'

import {ConnectionGeneration, ServerId, ServerUrl} from '#connections/contract.ts'

const PAGE = {gateway: 'ui://scope/scope/trace', upstream: 'ui://scope/trace'}

const SERVER = {
	generation: ConnectionGeneration.make('one'),
	id: ServerId.make('scope'),
	mode: 'deslop' as const,
	name: 'scope',
	url: Schema.decodeSync(ServerUrl)('https://scope.example.test/mcp')
}

it('names the page by its Gateway address', () => {
	const result = pageUnder(
		McpSchema.ReadResourceResult.make({
			contents: [
				McpSchema.TextResourceContents.make({text: 'other', uri: 'ui://scope/other'}),
				McpSchema.TextResourceContents.make({mimeType: MCP_APP_MIME, text: '<p>trace</p>', uri: 'ui://scope/trace'})
			]
		}),
		PAGE
	)
	assert.deepStrictEqual(
		Option.map(result, read => Array.map(read.contents, Struct.get('uri'))),
		Option.some(['ui://scope/scope/trace'])
	)
})

it('finds no page when the upstream sends none at the uri it named', () => {
	const result = pageUnder(
		McpSchema.ReadResourceResult.make({
			contents: [McpSchema.TextResourceContents.make({text: '<p>trace</p>', uri: 'ui://scope/trace'})]
		}),
		PAGE
	)
	assert.isTrue(Option.isNone(result))
})

it("keeps no page for a server under the Gateway's own id, so it cannot replace the Gateway's pages", () => {
	const tool = Schema.decodeSync(RemoteTool)({
		_meta: {ui: {resourceUri: 'ui://gateway/connections'}},
		inputSchema: {type: 'object'},
		name: 'list_mcp_connections'
	})
	const own = withAppPage({...SERVER, id: ServerId.make(GATEWAY_PAGE_ID)}, tool)
	assert.isTrue(Option.isNone(own.page))
	assert.deepStrictEqual(own.tool._meta, {ui: {}})
	assert.isTrue(Option.isSome(withAppPage(SERVER, tool).page))
})
