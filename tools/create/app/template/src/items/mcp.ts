import {Array, Effect, Option, Schema, Struct} from 'effect'

import {Tool} from 'effect/ai'

import {Tile} from '@deslop/components/wall'
import {WallView} from '@deslop/components/web/wall'
import {renderMcp, viewed} from '@deslop/runtime/server/mcp-app'
import {WallError} from '@deslop/runtime/shared/wall'

import {Items} from './server.ts'

const listItems = Tool.make('list_items', {
	description: 'List every item and how often it was counted.',
	failure: WallError,
	parameters: Tool.EmptyParams,
	success: Schema.Struct({items: Schema.Array(Schema.Struct(Struct.pick(Tile.fields, ['figure', 'name', 'words'])))})
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)

export const itemTools = viewed(listItems, {title: 'Items'})

export const itemToolHandlers = itemTools.toLayer(
	Effect.map(Items, items =>
		itemTools.of({
			list_items: () =>
				Effect.map(items.wall, wall => ({items: Array.map(wall.tiles, Struct.pick(['figure', 'name', 'words']))})),
			// The card draws the page's own wall, its first tile opened since nothing there can be pressed.
			list_items_view: () =>
				Effect.flatMap(items.wall, wall =>
					renderMcp(h =>
						WallView(h, {app: 'template-app', opened: Option.map(Array.head(wall.tiles), Struct.get('id')), wall})
					)
				)
		})
	)
)
