import {Array, Effect, Option, Schema, String} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {appView, renderMcp, resultView} from '@deslop/runtime/server/mcp-app'

import {ItemId, ItemsError} from './contract.ts'
import {ITEMS} from './mcp-app.ts'
import {Items} from './server.ts'
import {itemsList} from './view.ts'

const listItems = Tool.make('list_items', {
	description: 'List item titles alphabetically.',
	failure: ItemsError,
	parameters: Tool.EmptyParams,
	success: Schema.Struct({
		items: Schema.Array(Schema.Struct({id: Schema.OptionFromOptionalKey(ItemId), title: Schema.String}))
	})
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)
	.annotate(Tool.Meta, appView(ITEMS))

// The model reads titles only; the view draws the page's rows, read on the server.
export const itemTools = Toolkit.make(listItems, resultView(listItems, ITEMS))

export const itemToolHandlers = itemTools.toLayer(
	Effect.map(Items, items =>
		itemTools.of({
			list_items: () =>
				Effect.map(items.list, entries => ({
					items: Array.map(entries, item => ({
						id: String.isEmpty(item.body) ? Option.none<ItemId>() : Option.some(item.id),
						title: item.title
					}))
				})),
			list_items_view: () => Effect.flatMap(items.list, list => renderMcp(h => itemsList(h, list)))
		})
	)
)
