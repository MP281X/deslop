import {Array, Effect, Schema, Struct} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {Tile} from '@deslop/components/wall'
import {WallCard} from '@deslop/components/web/wall'
import {renderMcp, viewed} from '@deslop/runtime/server/mcp-app'
import {WallError} from '@deslop/runtime/shared/wall'

import {Items} from './server.ts'

const listItems = Tool.make('list_items', {
	description: 'List every item and its count.',
	failure: WallError,
	parameters: Tool.EmptyParams,
	success: Schema.Struct({
		items: Schema.Array(Schema.Struct(Struct.pick(Tile.fields, ['figure', 'id', 'name', 'words'])))
	})
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)

export const itemTools = Toolkit.make(viewed(listItems, {title: 'Items'}))

export const itemToolHandlers = itemTools.toLayer(
	Effect.map(Items, items =>
		itemTools.of({
			list_items: Effect.fnUntraced(function* () {
				const wall = yield* items.wall
				yield* renderMcp(h => WallCard(h, {app: 'template-app', noun: 'items', wall}))
				return {items: Array.map(wall.tiles, Struct.pick(['figure', 'id', 'name', 'words']))}
			})
		})
	)
)
