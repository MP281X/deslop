import {Array, Effect, Option, Schema, String, Tuple, pipe} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {NOT_FOUND, noneOf} from '@deslop/components/format'
import {Button} from '@deslop/components/web/controls'
import {Prose, ProseText} from '@deslop/components/web/detail'
import {Empty} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Cell, RowMore, Table, TableRow, Text} from '@deslop/components/web/table'
import {McpFragment, appOnly, appView, layerMcpView, renderMcp, resultView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import {ItemId, ItemsError} from './contract.ts'
import {Items} from './server.ts'

const TITLE = {label: 'Item', width: 'minmax(0, 1fr)'}

const ITEMS: AppUri = 'ui://template-app/items'

type Listed = {readonly id: Option.Option<ItemId>; readonly title: string}

// The items as list_items answers them; Read opens one body, which only that deliberate tap reads.
function itemsView(
	h: WebHost,
	items: readonly (readonly [item: Listed, read: Option.Option<string>])[],
	open: Option.Option<{readonly body: string; readonly id: ItemId}>
) {
	if (Array.isReadonlyArrayEmpty(items)) return Empty(h, {symbol: 'magnifyingglass', title: noneOf('items')})
	return Table(h, {
		columns: [TITLE],
		headless: true,
		key: 'items',
		label: 'Items',
		rows: Array.flatMap(items, entry => {
			const body = Option.filter(open, shown => Option.contains(entry[0].id, shown.id))
			return [
				TableRow(h, {key: entry[0].title}).children(
					Cell(h, TITLE, {name: true}).children(
						Text(h, {text: entry[0].title}),
						Option.isNone(body) &&
							Option.getOrUndefined(
								Option.map(entry[1], args =>
									Button(h).attrs({'data-args': args, 'data-call': 'item_detail'}).children('Read')
								)
							)
					)
				),
				Option.getOrUndefined(
					Option.map(body, shown =>
						RowMore(h, `${shown.id}:body`).children(Prose(h).children(ProseText(h, 'paragraph').children(shown.body)))
					)
				)
			]
		})
	})
}

// Each item with its Read button's arguments, as the JSON the page passes back, where it has a body.
const withReads = Effect.fnUntraced(function* (items: readonly Listed[]) {
	return yield* pipe(
		items,
		Effect.forEach(
			item =>
				Effect.map(
					item.id.pipe(
						Option.map(id => Schema.encodeEffect(Schema.fromJsonString(Schema.Struct({id: ItemId})))({id})),
						Effect.transposeOption
					),
					read => Tuple.make(item, read)
				),
			{concurrency: 1}
		),
		Effect.mapError(cause => ItemsError.make({cause: Option.some(cause), message: 'Cannot draw the items'}))
	)
})

// The opening result is the list. Only a deliberate disclosure reads a private body.
export const itemResource = layerMcpView({name: 'Items', tool: 'list_items', uri: ITEMS})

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

export const itemTools = Toolkit.make(
	listItems,
	// The list's first view: list_items's answer, drawn as the model received it.
	resultView(listItems, ITEMS),
	Tool.make('item_detail', {
		description: 'The items with one body open, for the items view.',
		failure: ItemsError,
		parameters: Schema.Struct({id: ItemId}),
		success: McpFragment
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appOnly(ITEMS))
)

export const itemToolHandlers = itemTools.toLayer(
	Effect.map(Items, items => {
		const listed = Effect.map(items.list, entries =>
			Array.map(entries, item => ({
				id: String.isEmpty(item.body) ? Option.none<ItemId>() : Option.some(item.id),
				title: item.title
			}))
		)
		return itemTools.of({
			item_detail: Effect.fnUntraced(function* (input) {
				const body = yield* Effect.flatMap(
					items.detail(input.id),
					Option.match({
						onNone: () => Effect.fail(ItemsError.make({message: NOT_FOUND})),
						onSome: item => Effect.succeed(item.body)
					})
				)
				const rows = yield* withReads(yield* listed)
				return yield* renderMcp(h => itemsView(h, rows, Option.some({body, id: input.id})))
			}),
			list_items: () => Effect.map(listed, found => ({items: found})),
			list_items_view: Effect.fnUntraced(function* (input) {
				const rows = yield* withReads(input.result.items)
				return yield* renderMcp(h => itemsView(h, rows, Option.none()))
			})
		})
	})
)
