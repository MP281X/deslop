import {Boolean, Effect, Layer, String, pipe} from 'effect'

import {McpServer, Toolkit} from 'effect/ai'
import {Headers, HttpRouter, HttpServerRequest, HttpServerResponse} from 'effect/http'

import {Auth} from '@deslop/runtime/server/auth'
import {runApp} from '@deslop/runtime/server/cli'
import {layerMcp, layerRpc} from '@deslop/runtime/server/http'
import {ToolPath} from '@deslop/runtime/server/process'
import {dataDirectory} from '@deslop/runtime/server/store'

import {RpcContracts} from '#contracts'

import {exposuresHandlers, exposuresToolHandlers, exposuresTools} from '#exposures/handlers.ts'
import {Exposures} from '#exposures/server.ts'
import {inventoryHandlers, inventoryToolHandlers, inventoryTools} from '#inventory/handlers.ts'
import {Inventory} from '#inventory/server.ts'
import {liveHostControls} from '#machine/controls.ts'
import {Machine} from '#machine/server.ts'
import {metricsHandlers, metricsToolHandlers, metricsTools} from '#metrics/handlers.ts'
import {Metrics} from '#metrics/server.ts'
import {pushHandlers} from '#push/handlers.ts'
import {ServiceAlerts} from '#push/server.ts'
import icon from '#web/icon.svg'

const toolkit = Toolkit.merge(inventoryTools, metricsTools, exposuresTools)

function isPage(response: HttpServerResponse.HttpServerResponse) {
	return String.startsWith('text/html')(response.headers['content-type'] ?? '')
}

const signedInFraming = HttpRouter.middleware(
	Effect.gen(function* () {
		const auth = yield* Auth
		return app =>
			Effect.gen(function* () {
				const response = yield* app
				const revalidating = response.status === 304 && response.headers['cache-control'] === 'no-cache'
				if (!isPage(response) && !revalidating) return response
				const request = yield* HttpServerRequest.HttpServerRequest
				if (!(yield* Effect.isSuccess(auth.user(request.headers)))) return response

				// Don't reuse a cached anonymous document when the same URL is now signed in.
				const fresh = yield* Boolean.match(revalidating, {
					onFalse: () => Effect.succeed(response),
					onTrue: () =>
						Effect.provideService(
							app,
							HttpServerRequest.HttpServerRequest,
							request.modify({headers: Headers.removeMany(request.headers, ['if-none-match', 'if-modified-since'])})
						)
				})
				if (!isPage(fresh)) return response
				return HttpServerResponse.setHeaders(fresh, {
					'cache-control': 'no-store',
					'content-security-policy': "frame-ancestors 'none'"
				})
			})
	}),
	{global: true}
)

const layerServices = Layer.unwrap(
	Effect.gen(function* () {
		const directory = yield* dataDirectory
		const live = yield* liveHostControls(directory)
		const inventory = Boolean.match(live, {
			onFalse: () => Layer.provide(Inventory.scratchControls, Inventory.layer),
			onTrue: () => Inventory.layer
		})
		return pipe(
			Layer.provideMerge(ServiceAlerts.layer, Machine.layer),
			// Live exposures read port owners from the inventory.
			Layer.provideMerge(
				Boolean.match(live, {onFalse: () => Exposures.scratch, onTrue: () => Exposures.layer(directory)})
			),
			Layer.provideMerge(Layer.provideMerge(Metrics.layer, inventory)),
			Layer.provide(ToolPath.layer)
		)
	})
)

runApp({
	icon,
	routes: Layer.provide(
		Layer.mergeAll(
			signedInFraming,
			layerRpc({
				group: RpcContracts,
				handlers: Layer.mergeAll(inventoryHandlers, metricsHandlers, exposuresHandlers, pushHandlers)
			}),
			layerMcp({
				contracts: toolkit,
				instructions:
					'Use list_apps for the machine’s inventory and read_resource_history for resource comparisons. create_exposure and remove_exposure manage owned HTTPS mappings; run_job starts scheduled jobs.',
				registrations: Layer.provide(
					McpServer.toolkit(toolkit),
					Layer.mergeAll(inventoryToolHandlers, metricsToolHandlers, exposuresToolHandlers)
				)
			})
		),
		layerServices
	)
})
