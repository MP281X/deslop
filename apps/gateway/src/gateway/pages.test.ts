import {assert, it} from '@effect/vitest'

import {Array, Option} from 'effect'

import {McpSchema} from 'effect/ai'

import {MCP_APP_MIME, pageUnder} from './pages.ts'

const PAGE = {gateway: 'ui://scope/scope/trace', upstream: 'ui://scope/trace'}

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
		Option.map(result, read => Array.map(read.contents, content => content.uri)),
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
