import {Array, Context, Duration, Effect, Exit, Layer, Metric, MutableRef, String} from 'effect'

import {HttpMiddleware, HttpRouter, HttpServerRequest} from 'effect/http'

import type {NamedRoute} from '#server/route-name.ts'
import {routeName} from '#server/route-name.ts'
import {httpDuration, httpRequests} from '#shared/metrics.ts'
import {MANIFEST_PATH, RPC_PATH} from '#shared/schema.ts'

export const OTLP_PATHS = ['/v1/traces', '/v1/logs', '/v1/metrics']

export function isStaticOrUpgrade(request: HttpServerRequest.HttpServerRequest) {
	const path = Array.headNonEmpty(String.split(request.url, '?'))
	return (
		(path === RPC_PATH && String.toLowerCase(request.headers['upgrade'] ?? '') === 'websocket') ||
		String.startsWith(path, '/assets/') ||
		Array.contains(['/icon', '/favicon.ico', '/apple-touch-icon.png', MANIFEST_PATH], path)
	)
}

function statusClass(status: number) {
	if (status >= 500) return '5xx'
	if (status >= 400) return '4xx'
	if (status >= 300) return '3xx'
	return '2xx'
}

// Counts and times non-static HTTP requests under their route template; OTLP ingestion stays excluded so Scope does not inflate its own traffic.
export const httpMetrics = HttpMiddleware.make(app =>
	Effect.gen(function* () {
		const request = yield* HttpServerRequest.HttpServerRequest
		const path = Array.headNonEmpty(String.split(request.url, '?'))
		if (isStaticOrUpgrade(request) || Array.contains(OTLP_PATHS, path)) return yield* app
		const routeLabel = (yield* HttpMiddleware.SpanNameGenerator)(request)
		const [duration, exit] = yield* Effect.timed(Effect.exit(app))
		const status = Exit.isSuccess(exit) ? statusClass(exit.value.status) : 'failed'
		yield* Metric.update(Metric.withAttributes(httpRequests, {route: routeLabel, status}), 1)
		yield* Metric.update(Metric.withAttributes(httpDuration, {route: routeLabel}), Duration.toMillis(duration))
		return yield* Exit.isSuccess(exit) ? Effect.succeed(exit.value) : Effect.failCause(exit.cause)
	})
)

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
