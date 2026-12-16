import {Array, Effect, Option, Schema, String} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {appOnly, appView, layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import {ItemId, ItemsError} from './contract.ts'
import {Items} from './server.ts'

const ITEMS: AppUri = 'ui://template-app/items'

// The opening result is the list. Only a deliberate disclosure reads a private body.
export const itemResource = layerMcpView({
	name: 'Items',
	script: `
function render({items}) {
  const view = document.createDocumentFragment()
  if (!items.length) view.append('No items')
  for (const {title,id} of items) {
    if (!id) {
      const row = document.createElement('div')
      row.textContent = title
      view.append(row)
      continue
    }
    const detail = document.createElement('details')
    const summary = document.createElement('summary')
    summary.textContent = title
    detail.append(summary)
    detail.ontoggle = async () => {
      if (!detail.open || detail.childElementCount > 1) return
      const body = document.createElement('p')
      body.textContent = 'Loading…'
      detail.append(body)
      try {
        const result = await app.latest(app.call('item_detail', {id}))
        body.textContent = result.body
      } catch {
        body.remove()
        detail.open = false
        summary.textContent = title + ' · Retry'
        return
      }
      summary.textContent = title
    }
    view.append(detail)
  }
  return view
}
`,
	style: `#out{overflow-wrap:anywhere}#out summary{display:list-item;list-style:revert}#out summary::-webkit-details-marker{display:revert}#out details>p{margin:0 0 8px 16px;white-space:pre-wrap}`,
	tool: 'list_items',
	uri: ITEMS
})

export const itemTools = Toolkit.make(
	Tool.make('list_items', {
		description: 'List item titles alphabetically.',
		failure: ItemsError,
		parameters: Tool.EmptyParams,
		success: Schema.Struct({
			items: Schema.Array(Schema.Struct({id: Schema.OptionFromOptionalKey(ItemId), title: Schema.String}))
		})
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appView(ITEMS)),
	Tool.make('item_detail', {
		description: 'Read one item body for display.',
		failure: ItemsError,
		parameters: Schema.Struct({id: ItemId}),
		success: Schema.Struct({body: Schema.String})
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appOnly(ITEMS))
)

export const itemToolHandlers = itemTools.toLayer(
	Effect.map(Items, items =>
		itemTools.of({
			item_detail: Effect.fnUntraced(function* (input) {
				const item = yield* items.detail(input.id)
				if (Option.isNone(item)) return yield* ItemsError.make({message: 'Item not found'})
				return item.value
			}),
			list_items: () =>
				Effect.map(items.list, entries => ({
					items: Array.map(entries, item => ({
						id: String.isEmpty(item.body) ? Option.none() : Option.some(item.id),
						title: item.title
					}))
				}))
		})
	)
)
