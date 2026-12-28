import {Array, Effect, Layer} from 'effect'

import {noneOf, nounOf} from '@deslop/components/format'
import {figureWidget, FigureScene} from '@deslop/components/widget'
import {runApp} from '@deslop/runtime/server/cli'
import {layerMcp} from '@deslop/runtime/server/mcp'
import {Notice, NoticeId, layerNotifications} from '@deslop/runtime/server/notifications'
import {layerRpc} from '@deslop/runtime/server/rpc'
import {layerWidget, widgetOf} from '@deslop/runtime/server/widget'
import {WallRpcs} from '@deslop/runtime/shared/wall'

import icon from './icon.svg'

import {itemToolHandlers, itemTools} from '#items/mcp.ts'
import {Items} from '#items/server.ts'

runApp({
	// Whom it opens to at most; each call below says for itself who may make it.
	access: 'admin',
	icon,
	routes: Layer.provide(
		Layer.mergeAll(
			layerRpc({
				group: WallRpcs.admin,
				handlers: WallRpcs.admin.toLayer(
					Effect.map(Items, items =>
						WallRpcs.admin.of({'wall.act': input => items.remove(input.tile), 'wall.watch': () => items.watch})
					)
				)
			}),
			layerNotifications({
				access: 'admin',
				cooldown: '30 minutes',
				every: '1 minute',
				read: Effect.flatMap(Items, items =>
					Effect.map(items.wall, wall =>
						Array.isReadonlyArrayEmpty(wall.tiles)
							? [
									Notice.make({
										body: 'The last item was removed.',
										id: NoticeId.make('empty'),
										thread: 'items',
										title: noneOf('items left')
									})
								]
							: []
					)
				)
			}),
			layerWidget(
				widgetOf(FigureScene),
				Effect.map(Items, items =>
					Effect.map(items.wall, wall =>
						figureWidget(wall.tiles, {
							figure: `${wall.tiles.length}`,
							words: nounOf(wall.tiles.length, 'item', 'items')
						})
					)
				),
				'admin'
			),
			layerMcp({
				access: {list_items: 'admin'},
				handlers: itemToolHandlers,
				instructions: 'Use list_items to see the current items.',
				toolkit: itemTools
			})
		),
		Items.layer
	)
})
