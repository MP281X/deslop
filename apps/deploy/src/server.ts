import {Effect, Layer, Option, String} from 'effect'
import type {Types} from 'effect'

import {McpServer, Toolkit} from 'effect/ai'
import {Headers, HttpServerRequest, HttpServerResponse} from 'effect/http'

import {Auth, optionalUser} from '@deslop/runtime/server/auth'
import {runApp} from '@deslop/runtime/server/cli'
import {layerMcp, layerRpc} from '@deslop/runtime/server/http'
import {ToolPath} from '@deslop/runtime/server/process'
import {dataDirectory} from '@deslop/runtime/server/store'

import {RpcContracts} from '#contracts'

import {exposuresToolHandlers, exposuresTools} from '#exposures/handlers.ts'
import {Exposures} from '#exposures/server.ts'
import {inventoryHandlers, inventoryToolHandlers, inventoryTools} from '#inventory/handlers.ts'
import {appsResource} from '#inventory/mcp-app.ts'
import {Inventory} from '#inventory/server.ts'
import {liveHostControls} from '#machine/controls.ts'
import {Machine} from '#machine/server.ts'
import {metricsHandlers, metricsToolHandlers, metricsTools} from '#metrics/handlers.ts'
import {resourcesResource} from '#metrics/mcp-app.ts'
import {Metrics} from '#metrics/server.ts'
import {pushHandlers} from '#push/handlers.ts'
import {ServiceAlerts} from '#push/server.ts'
import icon from '#web/icon.svg'

const toolkit = Toolkit.merge(inventoryTools, metricsTools, exposuresTools)

function isPage(response: HttpServerResponse.HttpServerResponse) {
	return String.startsWith(response.headers['content-type'] ?? '', 'text/html')
}

// Wraps every answer, so a signed-in page is never cached or framed.
const signedInFraming = Effect.gen(function* () {
	const auth = yield* Auth
	return Effect.fnUntraced(function* (app: Effect.Effect<HttpServerResponse.HttpServerResponse, Types.unhandled>) {
		const response = yield* app
		const revalidating = response.status === 304 && response.headers['cache-control'] === 'no-cache'
		if (!isPage(response) && !revalidating) return response
		const request = yield* HttpServerRequest.HttpServerRequest
		if (
			Option.isNone(yield* Effect.catchTag(optionalUser(auth, request.headers), 'AuthError', () => Effect.succeedNone))
		) {
			return response
		}

		// Don't reuse a cached anonymous document when the same URL is now signed in.
		const fresh = yield* revalidating
			? Effect.provideService(
					app,
					HttpServerRequest.HttpServerRequest,
					request.modify({headers: Headers.removeMany(request.headers, ['if-none-match', 'if-modified-since'])})
				)
			: Effect.succeed(response)
		if (!isPage(fresh)) return response
		return HttpServerResponse.setHeaders(fresh, {
			'cache-control': 'no-store',
			'content-security-policy': "frame-ancestors 'none'"
		})
	})
})

const layerServices = Layer.unwrap(
	Effect.gen(function* () {
		const directory = yield* dataDirectory
		const live = yield* liveHostControls(directory)
		const inventory = live ? Inventory.layer : Layer.provide(Inventory.scratchControls, Inventory.layer)
		return Layer.merge(ServiceAlerts.layer, Machine.layer).pipe(
			// Live exposures read port owners from the inventory.
			Layer.provideMerge(live ? Exposures.layer(directory) : Exposures.scratch),
			Layer.provideMerge(Layer.provideMerge(Metrics.layer, inventory)),
			Layer.provide(ToolPath.layer)
		)
	})
)

runApp({
	icon,
	middleware: signedInFraming,
	routes: Layer.provide(
		Layer.mergeAll(
			layerRpc({group: RpcContracts, handlers: Layer.mergeAll(inventoryHandlers, metricsHandlers, pushHandlers)}),
			layerMcp({
				instructions:
					'Use list_apps for the machine’s inventory and read_resource_history for focused window CPU, RAM and disk comparisons. create_exposure and remove_exposure manage owned HTTPS mappings.',
				registrations: McpServer.toolkit(toolkit).pipe(
					Layer.provide(Layer.mergeAll(inventoryToolHandlers, metricsToolHandlers, exposuresToolHandlers)),
					Layer.merge(appsResource),
					Layer.merge(resourcesResource)
				)
			})
		),
		layerServices
	)
})
