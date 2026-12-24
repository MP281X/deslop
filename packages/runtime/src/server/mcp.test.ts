import {assert, it} from '@effect/vitest'

import {Array, Context, Effect, FileSystem, Layer, Path, Schema, Struct} from 'effect'

// oxlint-disable-next-line @deslop/lint/test-boundaries -- which page a tool brings shows only in the registry it is added to.
import {McpServer, Tool, Toolkit} from 'effect/ai'

import {McpFragment, viewed} from './mcp-app.ts'
import {layerStructuredTools} from './mcp.ts'

function tool<const Name extends Lowercase<string>>(name: Name) {
	return Tool.make(name, {parameters: Tool.EmptyParams, success: Schema.Struct({done: Schema.Boolean})})
}

const tools = Toolkit.merge(viewed(tool('list_items'), {title: 'Items'}), Toolkit.make(tool('count_item')))

const registered = McpServer.toolkit(tools).pipe(
	Layer.provide(
		tools.toLayer({
			count_item: () => Effect.succeed({done: true}),
			list_items: () => Effect.succeed({done: true}),
			list_items_view: () => Effect.succeed(McpFragment.make({html: ''}))
		})
	),
	Layer.provideMerge(layerStructuredTools),
	Layer.provide([
		McpServer.McpServer.layer,
		Path.layer,
		FileSystem.layerNoop({exists: () => Effect.succeed(false), readFileString: () => Effect.succeed('')})
	])
)

it.effect(
	'gives a viewed tool the one page its picture is drawn in, and a plain tool none',
	Effect.fnUntraced(function* () {
		const server = Context.get(yield* Layer.build(registered), McpServer.McpServer)
		assert.deepStrictEqual(
			Array.map(server.resources, each => Struct.pick(each.resource, ['name', 'uri'])),
			[{name: 'Items', uri: 'ui://deslop/list_items'}]
		)
		assert.deepStrictEqual(
			Array.map(server.tools, each => [each.tool.name, each.tool._meta]),
			[
				['list_items', {ui: {resourceUri: 'ui://deslop/list_items'}}],
				['list_items_view', {ui: {resourceUri: 'ui://deslop/list_items', visibility: ['app']}}],
				['count_item', undefined]
			]
		)
	})
)
