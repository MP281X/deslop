import {Effect, Layer} from 'effect'

import {nounOf} from '@deslop/components/format'
import {figureWidget, FigureScene} from '@deslop/components/widget'
import {runApp} from '@deslop/runtime/server/cli'
import {layerRpc} from '@deslop/runtime/server/http'
import {layerMcp} from '@deslop/runtime/server/mcp'
import {layerWidget, widgetOf} from '@deslop/runtime/server/widget'
import {WallRpcs} from '@deslop/runtime/shared/wall'

import icon from './icon.svg'

import {itemToolHandlers, itemTools} from '#items/mcp.ts'
import {Items} from '#items/server.ts'

runApp({
	icon,
	routes: Layer.provide(
		Layer.mergeAll(
			// part: web, iphone
			layerRpc({
				group: WallRpcs,
				handlers: WallRpcs.toLayer(
					Effect.map(Items, items =>
						WallRpcs.of({'wall.act': input => items.remove(input.tile), 'wall.watch': () => items.watch})
					)
				)
			}),
			// end part
			// part: iphone
			layerWidget(
				widgetOf(FigureScene),
				Effect.map(Items, items =>
					Effect.map(items.wall, wall =>
						figureWidget(wall.tiles, {
							figure: `${wall.tiles.length}`,
							words: nounOf(wall.tiles.length, 'item', 'items')
						})
					)
				)
			),
			// end part
			// part: mcp
			layerMcp({
				handlers: itemToolHandlers,
				instructions: 'Use list_items to see the current items.',
				toolkit: itemTools
			})
			// end part
		),
		Items.layer
	)
})
