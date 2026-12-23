import {Layer} from 'effect'

import {McpServer} from 'effect/ai'

import {runApp} from '@deslop/runtime/server/cli'
import {layerMcp, layerRpc} from '@deslop/runtime/server/http'

import {RpcContracts} from '#contracts'

import icon from './icon.svg'

import {itemsHandlers} from '#items/handlers.ts'
import {itemResource} from '#items/mcp-app.ts'
import {itemToolHandlers, itemTools} from '#items/mcp.ts'
import {Items} from '#items/server.ts'

runApp({
	icon,
	routes: Layer.provide(
		Layer.mergeAll(
			// part: web, iphone
			layerRpc({group: RpcContracts, handlers: itemsHandlers}),
			// end part
			// part: mcp
			layerMcp({
				instructions: 'Use list_items to see the current items.',
				registrations: McpServer.toolkit(itemTools).pipe(Layer.provide(itemToolHandlers), Layer.merge(itemResource))
			})
			// end part
		),
		Items.layer
	)
})
