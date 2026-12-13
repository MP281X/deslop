import {Array, Cause, Context, Duration, Effect, Exit, Layer, Metric, Option, Predicate, String, pipe} from 'effect'

import {FindMyWay, HttpMiddleware, HttpRouter, HttpServerError, HttpServerRequest} from 'effect/http'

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

// A dropped request is interrupted, not failed: the server adds its 499 response to the interrupt, so that is set aside first.
function statusOf(exit: Exit.Exit<{readonly status: number}, unknown>) {
	if (Exit.isSuccess(exit)) return statusClass(exit.value.status)
	const [response, rest] = HttpServerError.causeResponseStripped(exit.cause)
	return Option.match(rest, {
		onNone: () => statusClass(response.status),
		onSome: cause => (Cause.hasInterruptsOnly(cause) ? 'interrupted' : 'failed')
	})
}

// Counts and times non-static HTTP requests under their route template; OTLP ingestion stays excluded so Scope does not inflate its own traffic.
export const httpMetrics = HttpMiddleware.make(app =>
	Effect.gen(function* () {
		const request = yield* HttpServerRequest.HttpServerRequest
		const path = Array.headNonEmpty(String.split(request.url, '?'))
		if (isStaticOrUpgrade(request) || Array.contains(OTLP_PATHS, path)) return yield* app
		const routeLabel = (yield* HttpMiddleware.SpanNameGenerator)(request)
		return yield* app.pipe(
			Effect.onExit(exit =>
				Metric.update(Metric.withAttributes(httpRequests, {route: routeLabel, status: statusOf(exit)}), 1)
			),
			Effect.trackDuration(Metric.withAttributes(httpDuration, {route: routeLabel}), Duration.toMillis)
		)
	})
)

export type NamedRoute = {
	readonly method: HttpRouter.Route<unknown, unknown>['method']
	readonly path: FindMyWay.PathInput
}

// The templates routes are named after: the most specific match wins, a wildcard also names its bare base path, and a catch-all names nothing.
export function routeNames() {
	const matcher = FindMyWay.make<string>()
	function register(route: NamedRoute, path: FindMyWay.PathInput) {
		if (route.method === '*') matcher.all(path, route.path)
		else matcher.on(route.method, path, route.path)
	}
	return {
		add: (routes: readonly NamedRoute[]) => {
			Array.forEach(routes, route => {
				if (route.path === '*') return
				register(route, route.path)
				const stem = String.slice(route.path, 0, -2)
				pipe(
					Option.liftPredicate(String.isNonEmpty(stem) ? stem : '/', (path): path is FindMyWay.PathInput =>
						String.startsWith(path, '/')
					),
					Option.filter(() => String.endsWith(route.path, '/*')),
					Option.filter(path => !matcher.has(route.method === '*' ? 'GET' : route.method, path)),
					Option.map(path => register(route, path))
				)
			})
		},
		name: (method: string, url: string) => {
			const found = matcher.find(method, url) ?? (method === 'HEAD' ? matcher.find('GET', url) : undefined)
			return Predicate.isUndefined(found) ? method : `${method} ${found.handler}`
		}
	}
}

// The router and the templates its request spans are named after: out of an app's reach, like the router itself.
export class AppRouter extends Context.Service<
	AppRouter,
	{readonly named: (routes: readonly NamedRoute[]) => void; readonly router: HttpRouter.HttpRouter}
>()('@deslop/runtime/server/router/AppRouter') {}

export const layerAppRouter = Layer.effectContext(
	Effect.gen(function* () {
		const router = yield* HttpRouter.HttpRouter
		const names = routeNames()
		return Context.add(Context.make(AppRouter, {named: names.add, router}), HttpMiddleware.SpanNameGenerator, request =>
			names.name(request.method, request.url)
		)
	})
)
