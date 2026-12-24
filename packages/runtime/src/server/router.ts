import {Array, Context, Effect, Layer, String} from 'effect'

import {HttpMiddleware, HttpRouter} from 'effect/http'
import type {HttpServerRequest} from 'effect/http'

import {HANDSHAKES} from '#server/rounds.ts'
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

// The router, out of an app's reach.
export class AppRouter extends Context.Service<AppRouter, {readonly router: HttpRouter.HttpRouter}>()(
	'@deslop/runtime/server/router/AppRouter'
) {}

export const layerAppRouter = Layer.merge(
	Layer.effect(
		AppRouter,
		Effect.map(HttpRouter.HttpRouter, router => ({router}))
	),
	// Scope names a request after its method and the route it reached. A handshake has its whole name from the start, which is when it is held.
	Layer.succeed(HttpMiddleware.SpanNameGenerator, request => {
		const name = `${request.method} ${Array.headNonEmpty(String.split(request.url, '?'))}`
		return Array.contains(HANDSHAKES, name) ? name : request.method
	})
)
