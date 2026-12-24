import {Effect, Layer} from 'effect'

import {McpServer} from 'effect/ai'

import {runApp} from '@deslop/runtime/server/cli'
import {layerMcp, layerRpc} from '@deslop/runtime/server/http'
import {WallRpcs} from '@deslop/runtime/shared/wall'

import icon from './icon.svg'

import {itemsView} from '#items/mcp-app.ts'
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
						WallRpcs.of({'wall.act': input => items.count(input.tile), 'wall.watch': () => items.watch})
					)
				)
			}),
			// end part
			// part: mcp
			layerMcp({
				instructions: 'Use list_items to see the current items.',
				registrations: McpServer.toolkit(itemTools).pipe(Layer.provide(itemToolHandlers), Layer.merge(itemsView))
			})
			// end part
		),
		Items.layer
	)
})
