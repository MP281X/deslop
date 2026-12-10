import {Context, Effect, Layer, MutableRef} from 'effect'

import {HttpMiddleware, HttpRouter} from 'effect/http'

import type {NamedRoute} from '#server/route-name.ts'
import {routeName} from '#server/route-name.ts'

// The router and the templates its request spans are named after: out of an app's reach, like the router itself.
export class AppRouter extends Context.Service<
	AppRouter,
	{readonly named: (routes: readonly NamedRoute[]) => void; readonly router: HttpRouter.HttpRouter}
>()('@deslop/runtime/server/router/AppRouter') {}

export const layerAppRouter = Layer.effectContext(
	Effect.gen(function* () {
		const router = yield* HttpRouter.HttpRouter
		const routes = MutableRef.make<readonly NamedRoute[]>([])
		return Context.add(
			Context.make(AppRouter, {
				named: named => {
					MutableRef.update(routes, current => [...current, ...named])
				},
				router
			}),
			HttpMiddleware.SpanNameGenerator,
			request => routeName(MutableRef.get(routes), request.method, request.url)
		)
	})
)
