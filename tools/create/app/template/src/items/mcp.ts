import {Array, Effect, HashSet, Schema, Struct} from 'effect'

import {Tool} from 'effect/ai'

import {Tile} from '@deslop/components/wall'
import {WallCard} from '@deslop/components/web/wall'
import {renderMcp, viewed} from '@deslop/runtime/server/mcp-app'
import {WallError} from '@deslop/runtime/shared/wall'

import {Items} from './server.ts'

const listItems = Tool.make('list_items', {
	description: 'List every item and how often it was counted.',
	failure: WallError,
	parameters: Tool.EmptyParams,
	success: Schema.Struct({
		items: Schema.Array(Schema.Struct(Struct.pick(Tile.fields, ['figure', 'id', 'name', 'words'])))
	})
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)

export const itemTools = viewed(listItems, {title: 'Items'})

export const itemToolHandlers = itemTools.toLayer(
	Effect.map(Items, items =>
		itemTools.of({
			list_items: () =>
				Effect.map(items.wall, wall => ({
					items: Array.map(wall.tiles, Struct.pick(['figure', 'id', 'name', 'words']))
				})),
			// The card draws the page's own rows of what the model was told.
			list_items_view: input =>
				Effect.flatMap(items.wall, wall => {
					const told = HashSet.fromIterable(Array.map(input.result.items, Struct.get('id')))
					const tiles = Array.filter(wall.tiles, tile => HashSet.has(told, tile.id))
					return renderMcp(h => WallCard(h, {app: 'template-app', count: tiles.length, noun: 'items', tiles}))
				})
		})
	)
)
