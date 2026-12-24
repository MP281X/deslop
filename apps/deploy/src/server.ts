import {Effect, Function, Layer, Option, String} from 'effect'
import type {Types} from 'effect'

import {McpServer, Toolkit} from 'effect/ai'
import {Headers, HttpServerRequest, HttpServerResponse} from 'effect/http'

import {Auth, optionalUser} from '@deslop/runtime/server/auth'
import {runApp} from '@deslop/runtime/server/cli'
import {layerRpc} from '@deslop/runtime/server/http'
import {layerMcp} from '@deslop/runtime/server/mcp'
import {ToolPath} from '@deslop/runtime/server/process'
import {Installed} from '@deslop/runtime/server/scratch'
import {dataDirectory} from '@deslop/runtime/server/store'
import {WallRpcs} from '@deslop/runtime/shared/wall'

import icon from './icon.svg'

import {exposuresToolHandlers, exposuresTools} from '#exposures/mcp.ts'
import {Exposures} from '#exposures/server.ts'
import {MachineHealth} from '#health/server.ts'
import {inventoryToolHandlers, inventoryTools} from '#inventory/mcp.ts'
import {Inventory} from '#inventory/server.ts'
import {Machine} from '#machine/server.ts'
import {metricsToolHandlers, metricsTools} from '#metrics/mcp.ts'
import {Metrics} from '#metrics/server.ts'
import {deployNotifications} from '#push/notifications.ts'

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
		return MachineHealth.layer.pipe(
			Layer.provideMerge(Machine.layer),
			// Live exposures read port owners from the inventory.
			Layer.provideMerge((yield* Installed) ? Exposures.layer(directory) : Exposures.scratch),
			Layer.provideMerge(Layer.mergeAll(Metrics.layer, Inventory.layer)),
			Layer.provide(ToolPath.layer)
		)
	})
)

const handlers = WallRpcs.toLayer(
	Effect.map(MachineHealth, health =>
		WallRpcs.of({
			// Its tiles only show how things stand.
			'wall.act': Function.constant(Effect.void),
			'wall.watch': input => health.watch(input.range)
		})
	)
)

runApp({
	icon,
	middleware: signedInFraming,
	routes: Layer.provide(
		Layer.mergeAll(
			deployNotifications,
			layerRpc({group: WallRpcs, handlers}),
			layerMcp({
				instructions:
					'list_apps says what runs on the machine, what is down and why; read_resource_history says what used its CPU and RAM over a window and how full its disk was. create_exposure opens an app to the internet and remove_exposure closes it again.',
				registrations: Layer.provide(
					McpServer.toolkit(toolkit),
					Layer.mergeAll(inventoryToolHandlers, metricsToolHandlers, exposuresToolHandlers)
				)
			})
		),
		layerServices
	)
})
