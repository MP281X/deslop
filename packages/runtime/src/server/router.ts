import {Array, Context, Effect, Layer, Option, Predicate, String, pipe} from 'effect'

import {FindMyWay, HttpMiddleware, HttpRouter} from 'effect/http'
import type {HttpServerRequest} from 'effect/http'

import {MANIFEST_PATH, RPC_PATH} from '#shared/schema.ts'

const OTLP_PATHS = ['/v1/traces', '/v1/logs']

// Requests that say nothing of the app: its files, a socket opening, whose calls are recorded one by one, and what Scope receives, or it would record itself recording.
export function isUnrecorded(request: HttpServerRequest.HttpServerRequest) {
	const path = Array.headNonEmpty(String.split(request.url, '?'))
	return (
		(path === RPC_PATH && String.toLowerCase(request.headers['upgrade'] ?? '') === 'websocket') ||
		String.startsWith(path, '/assets/') ||
		Array.contains(['/icon', '/favicon.ico', '/apple-touch-icon.png', MANIFEST_PATH, ...OTLP_PATHS], path)
	)
}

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
