import {Layer} from 'effect'

import {McpServer} from 'effect/ai'

import {runApp} from '@deslop/runtime/server/cli'
import {layerMcp, layerRpc} from '@deslop/runtime/server/http'

import {RpcContracts} from '#contracts'

import {itemsHandlers} from '#items/handlers.ts'
import {itemResource} from '#items/mcp-app.ts'
import {itemToolHandlers, itemTools} from '#items/mcp.ts'
import {Items} from '#items/server.ts'
import icon from '#web/icon.svg'

runApp({
	icon,
	routes: layerRpc({group: RpcContracts, handlers: itemsHandlers}).pipe(
		Layer.merge(
			layerMcp({
				instructions: 'Use list_items to see the current items.',
				registrations: McpServer.toolkit(itemTools).pipe(Layer.provide(itemToolHandlers), Layer.merge(itemResource))
			})
		),
		Layer.provide(Items.layer)
	)
})
