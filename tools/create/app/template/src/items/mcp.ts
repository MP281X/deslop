import {String, Array, Effect, Schema, Struct} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import type {WebHost} from '@deslop/components/web/page'
import {McpFragment, appOnly, appView, layerMcpView, renderMcp} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import type {Item} from './contract.ts'
import {ItemsError} from './contract.ts'
import {Items} from './server.ts'
import {itemRow} from './web.ts'

const ITEMS: AppUri = 'ui://template-app/items'

export const itemResource = layerMcpView({
	name: 'Items',
	read: 'item_rows',
	style:
		'#out details{border-bottom:1px solid var(--rule)}#out details>p{margin:0 14px 12px 22px;overflow-wrap:anywhere}',
	tool: 'list_items',
	uri: ITEMS
})

export const itemTools = Toolkit.make(
	Tool.make('list_items', {
		description: 'List item titles in alphabetical order. The user can expand details inline.',
		failure: ItemsError,
		parameters: Tool.EmptyParams,
		success: Schema.Struct({titles: Schema.Array(Schema.String)})
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appView(ITEMS)),
	Tool.make('item_rows', {
		description: 'Show the items and their details on the items page.',
		failure: ItemsError,
		parameters: Tool.EmptyParams,
		success: McpFragment
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appOnly(ITEMS))
)

function itemRows(h: WebHost, entries: readonly Item[]) {
	if (Array.isReadonlyArrayEmpty(entries)) return h.p.children('No items')
	return h.div.children(
		...Array.map(entries, item =>
			String.isEmpty(item.body)
				? itemRow(h, item)
				: h.details.children(h.summary.children(itemRow(h, item)), h.p.children(item.body))
		)
	)
}

export const itemToolHandlers = itemTools.toLayer(
	Effect.map(Items, items =>
		itemTools.of({
			item_rows: Effect.fnUntraced(function* () {
				const entries = yield* items.list
				return yield* renderMcp(h => itemRows(h, entries))
			}),
			list_items: () => Effect.map(items.list, entries => ({titles: Array.map(entries, Struct.get('title'))}))
		})
	)
)
